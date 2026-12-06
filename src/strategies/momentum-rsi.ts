import { BaseStrategy, StrategyConfig } from './base.js';
import { AssetClass, Candle, Signal } from '../core/types.js';
import { Indicators } from '../indicators/index.js';

export interface MomentumRsiParams {
  rsiPeriod: number;
  rsiOversold: number;
  rsiOverbought: number;
  trendEmaPeriod: number;
  atrPeriod: number;
  riskRewardRatio: number;
}

export class MomentumRsiStrategy extends BaseStrategy {
  constructor(
    symbols: string[],
    assetClass: AssetClass = 'CRYPTO',
    customParams: Partial<MomentumRsiParams> = {}
  ) {
    const defaultParams: MomentumRsiParams = {
      rsiPeriod: 14,
      rsiOversold: 35,
      rsiOverbought: 70,
      trendEmaPeriod: 50,
      atrPeriod: 14,
      riskRewardRatio: 2.0,
      ...customParams
    };

    super({
      name: 'Momentum_RSI_Trend',
      symbols,
      assetClass,
      params: defaultParams
    });
  }

  public async onCandle(
    symbol: string,
    candle: Candle,
    candleHistory: Candle[]
  ): Promise<Signal | null> {
    const params = this.params as MomentumRsiParams;
    const minBars = Math.max(params.trendEmaPeriod, params.rsiPeriod, params.atrPeriod) + 5;

    if (candleHistory.length < minBars) {
      return null;
    }

    const closePrices = candleHistory.map(c => c.close);
    const rsiValues = Indicators.rsi(closePrices, params.rsiPeriod);
    const emaValues = Indicators.ema(closePrices, params.trendEmaPeriod);
    const atrValues = Indicators.atr(candleHistory, params.atrPeriod);

    const len = candleHistory.length - 1;
    const currentClose = candle.close;
    const currentRsi = rsiValues[len];
    const prevRsi = rsiValues[len - 1];
    const currentEma = emaValues[len];
    const currentAtr = atrValues[len];

    if (isNaN(currentRsi) || isNaN(currentEma) || isNaN(currentAtr)) {
      return null;
    }

    // Bullish Entry Condition:
    // 1. Trend alignment: Price is above the trend EMA
    // 2. Momentum confirmation: RSI crossed back above oversold threshold
    const isAboveEma = currentClose > currentEma;
    const rsiBullishCross = prevRsi <= params.rsiOversold && currentRsi > params.rsiOversold;

    if (isAboveEma && rsiBullishCross) {
      const stopLoss = currentClose - (currentAtr * 1.5);
      const riskDistance = currentClose - stopLoss;
      const takeProfit = currentClose + (riskDistance * params.riskRewardRatio);

      return {
        symbol,
        assetClass: this.assetClass,
        action: 'BUY',
        confidence: Math.min(0.9, 0.6 + (currentClose - currentEma) / currentClose),
        reason: `RSI crossed above oversold (${currentRsi.toFixed(1)}) with price above EMA${params.trendEmaPeriod}`,
        targetPrice: currentClose,
        stopLoss,
        takeProfit,
        indicators: {
          rsi: Number(currentRsi.toFixed(2)),
          ema: Number(currentEma.toFixed(2)),
          atr: Number(currentAtr.toFixed(4))
        }
      };
    }

    // Bearish / Exit Condition:
    // RSI has reached extreme overbought condition or crosses below 50 in a downtrend
    if (currentRsi >= params.rsiOverbought || (currentClose < currentEma && currentRsi < 45 && prevRsi >= 45)) {
      return {
        symbol,
        assetClass: this.assetClass,
        action: 'SELL',
        confidence: 0.8,
        reason: `RSI reached overbought (${currentRsi.toFixed(1)}) or trend breakdown`,
        targetPrice: currentClose,
        indicators: {
          rsi: Number(currentRsi.toFixed(2)),
          ema: Number(currentEma.toFixed(2))
        }
      };
    }

    return null;
  }
}
