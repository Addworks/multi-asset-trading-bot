import { BacktestConfig, BacktestResult, Candle, Position, TimeFrame, TradeRecord } from '../core/types.js';
import { BaseStrategy } from '../strategies/base.js';
import { RiskManager } from '../core/risk.js';
import { BacktestMetrics } from './metrics.js';
import { MtfCandleMap, TimeframeAggregator } from '../core/mtf.js';

export class BacktestEngine {
  private config: BacktestConfig;
  private strategy: BaseStrategy;
  private riskManager: RiskManager;

  constructor(strategy: BaseStrategy, config: Partial<BacktestConfig> = {}) {
    this.strategy = strategy;
    this.config = {
      symbol: config.symbol ?? 'BTC/USDT',
      assetClass: config.assetClass ?? 'CRYPTO',
      timeframe: config.timeframe ?? '1h',
      initialBalance: config.initialBalance ?? 10000,
      makerFeePercent: config.makerFeePercent ?? 0.02,
      takerFeePercent: config.takerFeePercent ?? 0.05,
      slippagePercent: config.slippagePercent ?? 0.03,
      ...config
    };

    this.riskManager = new RiskManager({
      maxPositionSizeUsd: this.config.initialBalance * 0.3,
      maxDrawdownPercent: 20,
      riskPerTradePercent: 2.0,
      slippageTolerancePercent: 1.0
    }, this.config.initialBalance);
  }

  public async run(candles: Candle[], mtfSeedCandles?: MtfCandleMap): Promise<BacktestResult> {
    if (candles.length < 50) {
      throw new Error(`Insufficient candle data for backtesting. Provided ${candles.length}, minimum 50 required.`);
    }

    let balance = this.config.initialBalance;
    let position: Position | null = null;
    const trades: TradeRecord[] = [];
    const equityCurve: Array<{ timestamp: number; equity: number }> = [];

    const candleHistory: Candle[] = [];
    const higherTimeframes: TimeFrame[] = ['5m', '15m', '1h', '4h', '1d'];
    const mtfState: MtfCandleMap | null = mtfSeedCandles ? {
      '1m': [...(mtfSeedCandles['1m'] ?? [])],
      '5m': [...(mtfSeedCandles['5m'] ?? [])],
      '15m': [...(mtfSeedCandles['15m'] ?? [])],
      '1h': [...(mtfSeedCandles['1h'] ?? [])],
      '4h': [...(mtfSeedCandles['4h'] ?? [])],
      '1d': [...(mtfSeedCandles['1d'] ?? [])]
    } : null;

    for (let i = 0; i < candles.length; i++) {
      const currentCandle = candles[i];
      candleHistory.push(currentCandle);

      if (mtfState) {
        mtfState['1m']!.push(currentCandle);
        if (mtfState['1m']!.length > 300) mtfState['1m']!.shift();
        for (const tf of higherTimeframes) {
          TimeframeAggregator.pushCandleToTimeframe(mtfState[tf]!, currentCandle, tf);
        }
      }

      const currentPrice = currentCandle.close;

      // 1. Check existing position for Stop-Loss or Take-Profit triggers
      if (position) {
        let exitReason: string | null = null;
        let exitPrice = currentPrice;

        if (position.side === 'LONG') {
          if (position.stopLoss && currentCandle.low <= position.stopLoss) {
            exitReason = 'Stop Loss triggered';
            exitPrice = position.stopLoss;
          } else if (position.takeProfit && currentCandle.high >= position.takeProfit) {
            exitReason = 'Take Profit triggered';
            exitPrice = position.takeProfit;
          }
        } else if (position.side === 'SHORT') {
          if (position.stopLoss && currentCandle.high >= position.stopLoss) {
            exitReason = 'Stop Loss triggered';
            exitPrice = position.stopLoss;
          } else if (position.takeProfit && currentCandle.low <= position.takeProfit) {
            exitReason = 'Take Profit triggered';
            exitPrice = position.takeProfit;
          }
        }

        if (exitReason) {
          // Apply slippage and fee to exit
          const slippageOffset = exitPrice * (this.config.slippagePercent / 100);
          const finalExitPrice = position.side === 'LONG' ? exitPrice - slippageOffset : exitPrice + slippageOffset;
          const fee = (finalExitPrice * position.amount) * (this.config.takerFeePercent / 100);
          
          const pnl = position.side === 'LONG'
            ? (finalExitPrice - position.entryPrice) * position.amount - fee
            : (position.entryPrice - finalExitPrice) * position.amount - fee;

          balance += (position.amount * position.entryPrice) + pnl;

          trades.push({
            id: `bt_trade_${i}`,
            symbol: this.config.symbol,
            assetClass: this.config.assetClass,
            exchange: 'BACKTEST',
            side: position.side === 'LONG' ? 'SELL' : 'BUY',
            price: finalExitPrice,
            amount: position.amount,
            cost: finalExitPrice * position.amount,
            fee,
            pnl,
            timestamp: currentCandle.timestamp,
            reason: exitReason
          });

          position = null;
        }
      }

      // 2. Query Strategy for signals
      const signal = mtfState
        ? await this.strategy.onMultiTimeframeCandle(this.config.symbol, currentCandle, mtfState)
        : await this.strategy.onCandle(this.config.symbol, currentCandle, candleHistory);

      if (signal) {
        if (!position && (signal.action === 'BUY' || signal.action === 'SELL')) {
          // Validate with Risk Manager
          const riskCheck = this.riskManager.validateSignal(signal, [], currentPrice);
          if (riskCheck.allowed && riskCheck.adjustedAmount && riskCheck.adjustedAmount > 0) {
            const slippageOffset = currentPrice * (this.config.slippagePercent / 100);
            const entryPrice = signal.action === 'BUY' ? currentPrice + slippageOffset : currentPrice - slippageOffset;
            const positionSizeUsd = riskCheck.adjustedAmount * entryPrice;

            if (positionSizeUsd <= balance) {
              const fee = positionSizeUsd * (this.config.takerFeePercent / 100);
              balance -= (positionSizeUsd + fee);

              position = {
                symbol: this.config.symbol,
                assetClass: this.config.assetClass,
                exchange: 'BACKTEST',
                side: signal.action === 'BUY' ? 'LONG' : 'SHORT',
                entryPrice,
                currentPrice,
                amount: riskCheck.adjustedAmount,
                unrealizedPnl: 0,
                unrealizedPnlPercent: 0,
                realizedPnl: 0,
                stopLoss: riskCheck.stopLoss ?? signal.stopLoss,
                takeProfit: riskCheck.takeProfit ?? signal.takeProfit,
                updatedAt: currentCandle.timestamp
              };
            }
          }
        } else if (position && (signal.action === 'CLOSE' || (position.side === 'LONG' && signal.action === 'SELL') || (position.side === 'SHORT' && signal.action === 'BUY'))) {
          // Manual strategy exit
          const slippageOffset = currentPrice * (this.config.slippagePercent / 100);
          const exitPrice = position.side === 'LONG' ? currentPrice - slippageOffset : currentPrice + slippageOffset;
          const fee = (exitPrice * position.amount) * (this.config.takerFeePercent / 100);

          const pnl = position.side === 'LONG'
            ? (exitPrice - position.entryPrice) * position.amount - fee
            : (position.entryPrice - exitPrice) * position.amount - fee;

          balance += (position.amount * position.entryPrice) + pnl;

          trades.push({
            id: `bt_trade_${i}`,
            symbol: this.config.symbol,
            assetClass: this.config.assetClass,
            exchange: 'BACKTEST',
            side: position.side === 'LONG' ? 'SELL' : 'BUY',
            price: exitPrice,
            amount: position.amount,
            cost: exitPrice * position.amount,
            fee,
            pnl,
            timestamp: currentCandle.timestamp,
            reason: signal.reason
          });

          position = null;
        }
      }

      // 3. Record Equity Curve
      let currentEquity = balance;
      if (position) {
        const unrealized = position.side === 'LONG'
          ? (currentPrice - position.entryPrice) * position.amount
          : (position.entryPrice - currentPrice) * position.amount;
        currentEquity += (position.amount * position.entryPrice) + unrealized;
      }

      this.riskManager.updateEquity(currentEquity);
      equityCurve.push({
        timestamp: currentCandle.timestamp,
        equity: Number(currentEquity.toFixed(2))
      });
    }

    // Force close open position at end of backtest to settle final PnL
    if (position) {
      const lastCandle = candles[candles.length - 1];
      const pnl = position.side === 'LONG'
        ? (lastCandle.close - position.entryPrice) * position.amount
        : (position.entryPrice - lastCandle.close) * position.amount;
      balance += (position.amount * position.entryPrice) + pnl;

      trades.push({
        id: `bt_trade_final`,
        symbol: this.config.symbol,
        assetClass: this.config.assetClass,
        exchange: 'BACKTEST',
        side: position.side === 'LONG' ? 'SELL' : 'BUY',
        price: lastCandle.close,
        amount: position.amount,
        cost: lastCandle.close * position.amount,
        fee: 0,
        pnl,
        timestamp: lastCandle.timestamp,
        reason: 'End of backtesting dataset'
      });
    }

    return BacktestMetrics.calculate(
      this.config.symbol,
      this.config.assetClass,
      this.config.initialBalance,
      balance,
      trades,
      equityCurve
    );
  }
}
