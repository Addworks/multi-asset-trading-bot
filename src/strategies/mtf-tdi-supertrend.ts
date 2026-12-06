import { BaseStrategy } from './base.js';
import { AssetClass, Candle, Signal, TimeFrame } from '../core/types.js';
import { MtfCandleMap, TimeframeAggregator } from '../core/mtf.js';
import { Indicators } from '../indicators/index.js';

export interface MtfTdiSuperTrendParams {
  // MT5 MACD (MACD.mq5)
  macdFast: number;
  macdSlow: number;
  macdSignal: number;
  macdSignalType: 'SMA' | 'EMA';
  m5PreTwistLines: number;

  // TDI (Traders Dynamic Index - TFLab)
  tdiRsiPeriod: number;
  tdiPriceLinePeriod: number;
  tdiTradeSignalPeriod: number;
  tdiVolatilityBandPeriod: number;
  tdiVolatilityBandStdDev: number;
  tdiOversold: number;
  tdiOverbought: number;

  // SuperTrend Plus (TFLab)
  supertrendAtrPeriod: number;
  supertrendMultiplier: number;
  supertrendBarWindow: number;

  // Execution & Counter-Trend Rules
  enableTrendScalp: boolean;
  enableCounterTrendScalp: boolean;
  counterTrendTargetPoints: number;
  pointSize: number;
  riskRewardRatio: number;
}

export interface TimeframeConfluence {
  timeframe: TimeFrame;
  macdBias: 'BUY' | 'SELL' | 'NEUTRAL';
  macdTwist: 'BUY' | 'SELL' | null;
  macdPreTwist: 'BUY' | 'SELL' | null;
  supertrendDir: 'UP' | 'DOWN' | null;
  supertrendSignal: 'BUY' | 'SELL' | null;
  tdiPriceLine: number;
  tdiSignalLine: number;
  tdiYellowLine: number;
  tdiSignal: string;
  passedBuy: boolean;
  passedSell: boolean;
  notes: string;
}

export interface MtfChecklistSnapshot {
  symbol: string;
  timestamp: number;
  currentPrice: number;
  m15HorizontalLine: number | null;
  m15VerticalLineTime: number | null;
  m15AnchorDirection: 'BUY' | 'SELL' | null;
  d1Trend: 'BUY' | 'SELL' | 'NEUTRAL';
  h4h1Aligned: 'BUY' | 'SELL' | 'DIVERGENT';
  stages: Record<'1d' | '4h' | '1h' | '15m' | '5m' | '1m', TimeframeConfluence>;
  buyScore: number;
  sellScore: number;
  activeSetup: 'TREND_BUY' | 'TREND_SELL' | 'COUNTER_SELL' | 'COUNTER_BUY' | 'NONE';
}

interface SymbolRuntimeState {
  m15HorizontalLine: number | null;
  m15VerticalLineTime: number | null;
  m15AnchorDirection: 'BUY' | 'SELL' | null;
  m1TdiWasOversold: boolean;
  m1TdiWasOverbought: boolean;
  lastSignalTimestamp: number;
  snapshot: MtfChecklistSnapshot | null;
}

export class MtfTdiSuperTrendStrategy extends BaseStrategy {
  private symbolStates: Map<string, SymbolRuntimeState> = new Map();

  constructor(
    symbols: string[],
    assetClass: AssetClass = 'FOREX',
    customParams: Partial<MtfTdiSuperTrendParams> = {}
  ) {
    const defaultPointSize =
      assetClass === 'FOREX' ? 0.0001 :
      assetClass === 'EQUITY' ? 0.01 :
      1.0; // Crypto / Indices

    const defaultParams: MtfTdiSuperTrendParams = {
      macdFast: 12,
      macdSlow: 26,
      macdSignal: 9,
      macdSignalType: 'SMA', // Matches MT5 MACD.mq5 SimpleMAOnBuffer
      m5PreTwistLines: 5,

      tdiRsiPeriod: 13,
      tdiPriceLinePeriod: 2,
      tdiTradeSignalPeriod: 7,
      tdiVolatilityBandPeriod: 34,
      tdiVolatilityBandStdDev: 1.6185,
      tdiOversold: 32,
      tdiOverbought: 68,

      supertrendAtrPeriod: 10,
      supertrendMultiplier: 3.0,
      supertrendBarWindow: 2,

      enableTrendScalp: true,
      enableCounterTrendScalp: true,
      counterTrendTargetPoints: 1000,
      pointSize: defaultPointSize,
      riskRewardRatio: 2.0,
      ...customParams
    };

    super({
      name: 'MTF_MACD_TDI_SuperTrend',
      symbols,
      assetClass,
      params: defaultParams
    });
  }

  private getState(symbol: string): SymbolRuntimeState {
    let st = this.symbolStates.get(symbol);
    if (!st) {
      st = {
        m15HorizontalLine: null,
        m15VerticalLineTime: null,
        m15AnchorDirection: null,
        m1TdiWasOversold: false,
        m1TdiWasOverbought: false,
        lastSignalTimestamp: 0,
        snapshot: null
      };
      this.symbolStates.set(symbol, st);
    }
    return st;
  }

  public getLatestSnapshots(): MtfChecklistSnapshot[] {
    const out: MtfChecklistSnapshot[] = [];
    for (const st of this.symbolStates.values()) {
      if (st.snapshot) out.push(st.snapshot);
    }
    return out;
  }

  public getSymbolSnapshot(symbol: string): MtfChecklistSnapshot | null {
    return this.symbolStates.get(symbol)?.snapshot ?? null;
  }

  public async onCandle(
    symbol: string,
    candle: Candle,
    candleHistory: Candle[]
  ): Promise<Signal | null> {
    // Fallback when invoked with a single timeframe array
    const snapshot = TimeframeAggregator.buildSnapshot(candleHistory);
    return this.onMultiTimeframeCandle(symbol, candle, snapshot);
  }

  public async onMultiTimeframeCandle(
    symbol: string,
    candle: Candle,
    mtfCandles: MtfCandleMap
  ): Promise<Signal | null> {
    const params = this.params as MtfTdiSuperTrendParams;
    const state = this.getState(symbol);

    const d1Candles = mtfCandles['1d'] ?? [];
    const h4Candles = mtfCandles['4h'] ?? [];
    const h1Candles = mtfCandles['1h'] ?? [];
    const m15Candles = mtfCandles['15m'] ?? [];
    const m5Candles = mtfCandles['5m'] ?? [];
    const m1Candles = mtfCandles['1m'] ?? [candle];

    // Require minimum bar counts for indicators on lower timeframes
    if (m1Candles.length < 40 || m5Candles.length < 30 || m15Candles.length < 30) {
      return null;
    }

    const d1Eval = this.evaluateSingleTimeframe('1d', d1Candles);
    const h4Eval = this.evaluateSingleTimeframe('4h', h4Candles);
    const h1Eval = this.evaluateSingleTimeframe('1h', h1Candles);
    const m15Eval = this.evaluateSingleTimeframe('15m', m15Candles);
    const m5Eval = this.evaluateSingleTimeframe('5m', m5Candles);
    const m1Eval = this.evaluateSingleTimeframe('1m', m1Candles);

    // 1. D1 Trend (Rule: * - D1 for trend Buy / Sell)
    const d1Trend = d1Eval.macdBias;

    // 2. H4 - H1 Must follow trend (Rule: * - H4 - H1 Must follow trend)
    const h4FollowsBuy = h4Eval.macdBias === 'BUY' || h4Eval.macdTwist === 'BUY';
    const h1FollowsBuy = h1Eval.macdBias === 'BUY' || h1Eval.macdTwist === 'BUY';
    const h4FollowsSell = h4Eval.macdBias === 'SELL' || h4Eval.macdTwist === 'SELL';
    const h1FollowsSell = h1Eval.macdBias === 'SELL' || h1Eval.macdTwist === 'SELL';

    const h4h1Aligned: 'BUY' | 'SELL' | 'DIVERGENT' =
      (d1Trend === 'BUY' && h4FollowsBuy && h1FollowsBuy) ? 'BUY' :
      (d1Trend === 'SELL' && h4FollowsSell && h1FollowsSell) ? 'SELL' :
      'DIVERGENT';

    d1Eval.passedBuy = d1Trend === 'BUY';
    d1Eval.passedSell = d1Trend === 'SELL';
    h4Eval.passedBuy = h4FollowsBuy;
    h4Eval.passedSell = h4FollowsSell;
    h1Eval.passedBuy = h1FollowsBuy;
    h1Eval.passedSell = h1FollowsSell;

    // 3. M15 Anchor Setup:
    // - M15 MACD twist from bottom to top (BUY) / signalling sell signal line (SELL)
    // - SuperTrend signal -> mark Vertical and Horizontal lines on M15
    // - TDI crossover below Yellow line (BUY) / above Yellow line (SELL)
    const m15Last = m15Candles[m15Candles.length - 1];
    const m15MacdBuy = m15Eval.macdTwist === 'BUY' || m15Eval.macdBias === 'BUY';
    const m15MacdSell = m15Eval.macdTwist === 'SELL' || m15Eval.macdBias === 'SELL';

    if (m15Eval.supertrendSignal === 'BUY' && m15MacdBuy) {
      state.m15HorizontalLine = m15Last.close;
      state.m15VerticalLineTime = m15Last.timestamp;
      state.m15AnchorDirection = 'BUY';
    } else if (m15Eval.supertrendSignal === 'SELL' && m15MacdSell) {
      state.m15HorizontalLine = m15Last.close;
      state.m15VerticalLineTime = m15Last.timestamp;
      state.m15AnchorDirection = 'SELL';
    } else if (state.m15HorizontalLine === null && m15Eval.supertrendDir) {
      // Seed initial anchor horizontal line from latest M15 close when SuperTrend aligns with MACD
      if (m15Eval.supertrendDir === 'UP' && m15MacdBuy) {
        state.m15HorizontalLine = m15Last.close;
        state.m15VerticalLineTime = m15Last.timestamp;
        state.m15AnchorDirection = 'BUY';
      } else if (m15Eval.supertrendDir === 'DOWN' && m15MacdSell) {
        state.m15HorizontalLine = m15Last.close;
        state.m15VerticalLineTime = m15Last.timestamp;
        state.m15AnchorDirection = 'SELL';
      }
    }

    const m15TdiBuy =
      (m15Eval.tdiSignal === 'CROSS_BELOW_YELLOW' || m15Eval.tdiSignal === 'CROSS_ABOVE_YELLOW' || m15Eval.tdiPriceLine > m15Eval.tdiSignalLine) &&
      m15Eval.tdiPriceLine <= m15Eval.tdiYellowLine + 5;
    const m15TdiSell =
      (m15Eval.tdiSignal === 'CROSS_ABOVE_YELLOW_BEAR' || m15Eval.tdiSignal === 'CROSS_BELOW_YELLOW_BEAR' || m15Eval.tdiPriceLine < m15Eval.tdiSignalLine) &&
      m15Eval.tdiPriceLine >= m15Eval.tdiYellowLine - 5;

    m15Eval.passedBuy = m15MacdBuy && m15Eval.supertrendDir === 'UP' && m15TdiBuy;
    m15Eval.passedSell = m15MacdSell && m15Eval.supertrendDir === 'DOWN' && m15TdiSell;

    // 4. M5 Confirmation:
    // - M5 MACD: 5 lines before twist confirmation (pre-twist convergence or confirmed twist)
    // - SuperTrend signal 1 or 2 candlesticks before or after, candle must close above/below M15 Horizontal Line
    // - TDI crossover yellow line
    const m5Last = m5Candles[m5Candles.length - 1];
    const m5CloseAboveM15 = state.m15HorizontalLine !== null ? m5Last.close > state.m15HorizontalLine : true;
    const m5CloseBelowM15 = state.m15HorizontalLine !== null ? m5Last.close < state.m15HorizontalLine : true;

    const m5MacdBuyOk = m5Eval.macdPreTwist === 'BUY' || m5Eval.macdTwist === 'BUY' || m5Eval.macdBias === 'BUY';
    const m5MacdSellOk = m5Eval.macdPreTwist === 'SELL' || m5Eval.macdTwist === 'SELL' || m5Eval.macdBias === 'SELL';
    const m5StBuyOk = m5Eval.supertrendSignal === 'BUY' || m5Eval.supertrendDir === 'UP';
    const m5StSellOk = m5Eval.supertrendSignal === 'SELL' || m5Eval.supertrendDir === 'DOWN';
    const m5TdiBuyOk = m5Eval.tdiSignal === 'CROSS_ABOVE_YELLOW' || m5Eval.tdiPriceLine > m5Eval.tdiYellowLine;
    const m5TdiSellOk = m5Eval.tdiSignal === 'CROSS_BELOW_YELLOW_BEAR' || m5Eval.tdiPriceLine < m5Eval.tdiYellowLine;

    m5Eval.passedBuy = m5MacdBuyOk && m5StBuyOk && m5CloseAboveM15 && m5TdiBuyOk;
    m5Eval.passedSell = m5MacdSellOk && m5StSellOk && m5CloseBelowM15 && m5TdiSellOk;

    // 5. M1 Execution Trigger:
    // - Track TDI oversold/overbought memory on M1
    if (m1Eval.tdiPriceLine <= params.tdiOversold) {
      state.m1TdiWasOversold = true;
    }
    if (m1Eval.tdiPriceLine >= params.tdiOverbought) {
      state.m1TdiWasOverbought = true;
    }

    const m1CloseAboveM15 = state.m15HorizontalLine !== null ? candle.close > state.m15HorizontalLine : true;
    const m1CloseBelowM15 = state.m15HorizontalLine !== null ? candle.close < state.m15HorizontalLine : true;

    // BUY Entry: M1 MACD twist/signal BUY + SuperTrend BUY + Close > M15 H-Line + TDI oversold -> cross above Yellow line
    const m1TdiCrossUpYellow = m1Eval.tdiSignal === 'CROSS_ABOVE_YELLOW' ||
      (m1Eval.tdiPriceLine > m1Eval.tdiYellowLine && m1Eval.tdiPriceLine > m1Eval.tdiSignalLine);
    const m1TdiCrossDownYellow = m1Eval.tdiSignal === 'CROSS_BELOW_YELLOW_BEAR' ||
      (m1Eval.tdiPriceLine < m1Eval.tdiYellowLine && m1Eval.tdiPriceLine < m1Eval.tdiSignalLine);

    const m1BuyTrigger =
      (m1Eval.macdTwist === 'BUY' || m1Eval.macdBias === 'BUY') &&
      (m1Eval.supertrendSignal === 'BUY' || m1Eval.supertrendDir === 'UP') &&
      m1CloseAboveM15 &&
      state.m1TdiWasOversold &&
      m1TdiCrossUpYellow;

    const m1SellTrigger =
      (m1Eval.macdTwist === 'SELL' || m1Eval.macdBias === 'SELL') &&
      (m1Eval.supertrendSignal === 'SELL' || m1Eval.supertrendDir === 'DOWN') &&
      m1CloseBelowM15 &&
      state.m1TdiWasOverbought &&
      m1TdiCrossDownYellow;

    m1Eval.passedBuy = m1BuyTrigger;
    m1Eval.passedSell = m1SellTrigger;

    const buyScore = [d1Eval, h4Eval, h1Eval, m15Eval, m5Eval, m1Eval].filter(s => s.passedBuy).length;
    const sellScore = [d1Eval, h4Eval, h1Eval, m15Eval, m5Eval, m1Eval].filter(s => s.passedSell).length;

    // Compute ATR for dynamic risk stops
    const m1AtrValues = Indicators.atr(m1Candles, params.supertrendAtrPeriod);
    const currentAtr = m1AtrValues[m1AtrValues.length - 1] || (candle.close * 0.002);

    let generatedSignal: Signal | null = null;
    let activeSetup: MtfChecklistSnapshot['activeSetup'] = 'NONE';

    // Full Trend-Following Scalping Signals
    if (params.enableTrendScalp) {
      if (
        d1Trend === 'BUY' &&
        h4h1Aligned === 'BUY' &&
        m15Eval.passedBuy &&
        m5Eval.passedBuy &&
        m1BuyTrigger
      ) {
        activeSetup = 'TREND_BUY';
        state.m1TdiWasOversold = false; // consume oversold state
        const stopLoss = state.m15HorizontalLine
          ? Math.min(state.m15HorizontalLine - currentAtr, candle.close - currentAtr * 2)
          : candle.close - currentAtr * 2;
        const riskDist = Math.max(candle.close - stopLoss, currentAtr);
        const takeProfit = candle.close + riskDist * params.riskRewardRatio;

        generatedSignal = {
          symbol,
          assetClass: this.assetClass,
          action: 'BUY',
          confidence: 0.92,
          reason: `MTF Trend Scalp BUY [6/6]: D1/H4/H1 Bullish, M15 H-Line ${state.m15HorizontalLine?.toFixed(2)}, M5 Pre-Twist + Close Above, M1 TDI Oversold Cross Yellow`,
          targetPrice: candle.close,
          stopLoss,
          takeProfit,
          indicators: {
            d1Macd: d1Trend,
            m15HorizontalLine: state.m15HorizontalLine ?? candle.close,
            m1TdiPrice: Number(m1Eval.tdiPriceLine.toFixed(2)),
            m1TdiYellow: Number(m1Eval.tdiYellowLine.toFixed(2)),
            supertrend: m1Eval.supertrendDir ?? 'UP'
          },
          meta: {
            setupType: 'TREND_BUY',
            m15HorizontalLine: state.m15HorizontalLine,
            m15VerticalLineTime: state.m15VerticalLineTime,
            score: `${buyScore}/6`
          }
        };
      } else if (
        d1Trend === 'SELL' &&
        h4h1Aligned === 'SELL' &&
        m15Eval.passedSell &&
        m5Eval.passedSell &&
        m1SellTrigger
      ) {
        activeSetup = 'TREND_SELL';
        state.m1TdiWasOverbought = false; // consume overbought state
        const stopLoss = state.m15HorizontalLine
          ? Math.max(state.m15HorizontalLine + currentAtr, candle.close + currentAtr * 2)
          : candle.close + currentAtr * 2;
        const riskDist = Math.max(stopLoss - candle.close, currentAtr);
        const takeProfit = candle.close - riskDist * params.riskRewardRatio;

        generatedSignal = {
          symbol,
          assetClass: this.assetClass,
          action: 'SELL',
          confidence: 0.92,
          reason: `MTF Trend Scalp SELL [6/6]: D1/H4/H1 Bearish, M15 H-Line ${state.m15HorizontalLine?.toFixed(2)}, M5 Confirmation + Close Below, M1 TDI Overbought Cross Yellow`,
          targetPrice: candle.close,
          stopLoss,
          takeProfit,
          indicators: {
            d1Macd: d1Trend,
            m15HorizontalLine: state.m15HorizontalLine ?? candle.close,
            m1TdiPrice: Number(m1Eval.tdiPriceLine.toFixed(2)),
            m1TdiYellow: Number(m1Eval.tdiYellowLine.toFixed(2)),
            supertrend: m1Eval.supertrendDir ?? 'DOWN'
          },
          meta: {
            setupType: 'TREND_SELL',
            m15HorizontalLine: state.m15HorizontalLine,
            m15VerticalLineTime: state.m15VerticalLineTime,
            score: `${sellScore}/6`
          }
        };
      }
    }

    // Counter-Trend NB Rule (+/- 1000 points):
    // - BUY page NB: When M1 TDI is overbought and SuperTrend signals Buy, enter short sell trade (+/- 1000 points)
    // - SELL page NB: When M1 TDI is oversold and SuperTrend signals Buy, enter short-term buy/counter trade (+/- 1000 points)
    if (!generatedSignal && params.enableCounterTrendScalp) {
      const targetOffset = params.counterTrendTargetPoints * params.pointSize;

      if (
        m1Eval.tdiPriceLine >= params.tdiOverbought &&
        m1Eval.supertrendDir === 'UP' &&
        m1Eval.tdiPriceLine < m1Eval.tdiSignalLine // TDI hooking down from overbought
      ) {
        activeSetup = 'COUNTER_SELL';
        generatedSignal = {
          symbol,
          assetClass: this.assetClass,
          action: 'SELL',
          confidence: 0.72,
          reason: `Counter-Trend Scalp SELL (NB Rule): M1 TDI Overbought (${m1Eval.tdiPriceLine.toFixed(1)} >= ${params.tdiOverbought}) during SuperTrend BUY, targeting ±${params.counterTrendTargetPoints} pts`,
          targetPrice: candle.close,
          stopLoss: candle.close + currentAtr * 2,
          takeProfit: Math.max(0.0001, candle.close - targetOffset),
          indicators: {
            m1TdiPrice: Number(m1Eval.tdiPriceLine.toFixed(2)),
            supertrend: m1Eval.supertrendDir ?? 'UP',
            targetPoints: params.counterTrendTargetPoints
          },
          meta: {
            setupType: 'COUNTER_TREND_1000PT',
            m15HorizontalLine: state.m15HorizontalLine
          }
        };
      } else if (
        m1Eval.tdiPriceLine <= params.tdiOversold &&
        m1Eval.supertrendSignal === 'BUY'
      ) {
        activeSetup = 'COUNTER_BUY';
        generatedSignal = {
          symbol,
          assetClass: this.assetClass,
          action: 'BUY',
          confidence: 0.72,
          reason: `Counter-Trend Scalp BUY (NB Rule): M1 TDI Oversold (${m1Eval.tdiPriceLine.toFixed(1)} <= ${params.tdiOversold}) + SuperTrend BUY signal, targeting ±${params.counterTrendTargetPoints} pts`,
          targetPrice: candle.close,
          stopLoss: Math.max(0.0001, candle.close - currentAtr * 2),
          takeProfit: candle.close + targetOffset,
          indicators: {
            m1TdiPrice: Number(m1Eval.tdiPriceLine.toFixed(2)),
            supertrend: m1Eval.supertrendDir ?? 'UP',
            targetPoints: params.counterTrendTargetPoints
          },
          meta: {
            setupType: 'COUNTER_TREND_1000PT',
            m15HorizontalLine: state.m15HorizontalLine
          }
        };
      }
    }

    // Update live checklist snapshot for UI inspection
    state.snapshot = {
      symbol,
      timestamp: candle.timestamp,
      currentPrice: candle.close,
      m15HorizontalLine: state.m15HorizontalLine,
      m15VerticalLineTime: state.m15VerticalLineTime,
      m15AnchorDirection: state.m15AnchorDirection,
      d1Trend,
      h4h1Aligned,
      stages: {
        '1d': d1Eval,
        '4h': h4Eval,
        '1h': h1Eval,
        '15m': m15Eval,
        '5m': m5Eval,
        '1m': m1Eval
      },
      buyScore,
      sellScore,
      activeSetup
    };

    if (generatedSignal) {
      state.lastSignalTimestamp = candle.timestamp;
    }

    return generatedSignal;
  }

  private evaluateSingleTimeframe(timeframe: TimeFrame, candles: Candle[]): TimeframeConfluence {
    const params = this.params as MtfTdiSuperTrendParams;

    if (candles.length < 30) {
      return {
        timeframe,
        macdBias: 'NEUTRAL',
        macdTwist: null,
        macdPreTwist: null,
        supertrendDir: null,
        supertrendSignal: null,
        tdiPriceLine: NaN,
        tdiSignalLine: NaN,
        tdiYellowLine: NaN,
        tdiSignal: 'INSUFFICIENT_DATA',
        passedBuy: false,
        passedSell: false,
        notes: `Waiting for ${candles.length}/30 bars`
      };
    }

    const closes = candles.map(c => c.close);
    const macd = Indicators.macd(
      closes,
      params.macdFast,
      params.macdSlow,
      params.macdSignal,
      params.macdSignalType
    );
    const tdi = Indicators.tdi(
      closes,
      params.tdiRsiPeriod,
      params.tdiPriceLinePeriod,
      params.tdiTradeSignalPeriod,
      params.tdiVolatilityBandPeriod,
      params.tdiVolatilityBandStdDev
    );
    const st = Indicators.supertrend(candles, params.supertrendAtrPeriod, params.supertrendMultiplier);

    const n = candles.length - 1;
    const currMacd = macd.macdLine[n];
    const prevMacd = macd.macdLine[n - 1];
    const currSig = macd.signalLine[n];
    const prevSig = macd.signalLine[n - 1];

    let macdBias: 'BUY' | 'SELL' | 'NEUTRAL' = 'NEUTRAL';
    if (!isNaN(currMacd) && !isNaN(currSig)) {
      if (currMacd > currSig || (currMacd > 0 && currMacd >= prevMacd)) {
        macdBias = 'BUY';
      } else if (currMacd < currSig || (currMacd < 0 && currMacd <= prevMacd)) {
        macdBias = 'SELL';
      }
    }

    // Check MACD twist within recent bar window
    let macdTwist: 'BUY' | 'SELL' | null = null;
    for (let k = Math.max(1, n - 2); k <= n; k++) {
      if (macd.macdLine[k - 1] <= macd.signalLine[k - 1] && macd.macdLine[k] > macd.signalLine[k]) {
        macdTwist = 'BUY';
      } else if (macd.macdLine[k - 1] >= macd.signalLine[k - 1] && macd.macdLine[k] < macd.signalLine[k]) {
        macdTwist = 'SELL';
      }
    }

    // M5 "5 lines before twist confirmation" -> 5 consecutive histogram bars converging toward zero
    let macdPreTwist: 'BUY' | 'SELL' | null = null;
    const lookback = params.m5PreTwistLines;
    if (n >= lookback) {
      let shrinkingNegative = true;
      let shrinkingPositive = true;
      for (let k = n - lookback + 1; k <= n; k++) {
        const hCurr = macd.histogram[k];
        const hPrev = macd.histogram[k - 1];
        if (isNaN(hCurr) || isNaN(hPrev)) {
          shrinkingNegative = false;
          shrinkingPositive = false;
          break;
        }
        if (!(hCurr < 0 && hPrev < 0 && hCurr > hPrev)) shrinkingNegative = false;
        if (!(hCurr > 0 && hPrev > 0 && hCurr < hPrev)) shrinkingPositive = false;
      }
      if (shrinkingNegative) macdPreTwist = 'BUY';
      if (shrinkingPositive) macdPreTwist = 'SELL';
    }

    // SuperTrend recent flip within 1-2 bars
    let stSignal: 'BUY' | 'SELL' | null = null;
    for (let k = Math.max(0, n - params.supertrendBarWindow); k <= n; k++) {
      if (st.signal[k]) stSignal = st.signal[k];
    }

    const currPriceLine = tdi.priceLine[n];
    const prevPriceLine = tdi.priceLine[n - 1];
    const currSignalLine = tdi.tradeSignalLine[n];
    const prevSignalLine = tdi.tradeSignalLine[n - 1];
    const currYellow = tdi.marketBaseLine[n];
    const prevYellow = tdi.marketBaseLine[n - 1];

    let tdiSignal = 'NEUTRAL';
    if (!isNaN(currPriceLine) && !isNaN(currYellow)) {
      if (prevPriceLine <= prevYellow && currPriceLine > currYellow) {
        tdiSignal = 'CROSS_ABOVE_YELLOW';
      } else if (prevPriceLine >= prevYellow && currPriceLine < currYellow) {
        tdiSignal = 'CROSS_BELOW_YELLOW_BEAR';
      } else if (prevPriceLine <= prevSignalLine && currPriceLine > currSignalLine && currPriceLine < currYellow) {
        tdiSignal = 'CROSS_BELOW_YELLOW'; // Green/Red bullish cross while below Yellow line
      } else if (prevPriceLine >= prevSignalLine && currPriceLine < currSignalLine && currPriceLine > currYellow) {
        tdiSignal = 'CROSS_ABOVE_YELLOW_BEAR'; // Green/Red bearish cross while above Yellow line
      } else if (currPriceLine <= params.tdiOversold) {
        tdiSignal = 'OVERSOLD';
      } else if (currPriceLine >= params.tdiOverbought) {
        tdiSignal = 'OVERBOUGHT';
      }
    }

    return {
      timeframe,
      macdBias,
      macdTwist,
      macdPreTwist,
      supertrendDir: st.direction[n],
      supertrendSignal: stSignal,
      tdiPriceLine: Number(currPriceLine.toFixed(2)),
      tdiSignalLine: Number(currSignalLine.toFixed(2)),
      tdiYellowLine: Number(currYellow.toFixed(2)),
      tdiSignal,
      passedBuy: false,
      passedSell: false,
      notes: `MACD:${macdBias}${macdTwist ? `(Twist:${macdTwist})` : macdPreTwist ? `(Pre:${macdPreTwist})` : ''} | ST:${st.direction[n] ?? 'N/A'} | TDI:${tdiSignal}`
    };
  }
}
