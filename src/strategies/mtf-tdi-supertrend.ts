import { BaseStrategy } from './base.js';
import { AssetClass, Candle, Signal, TimeFrame } from '../core/types.js';
import { MtfCandleMap, TimeframeAggregator } from '../core/mtf.js';
import { Indicators } from '../indicators/index.js';
import { CustomPlaybookRuleset, PlaybookParser, TimeframeRuleSpec } from './playbook-parser.js';

export type StrategyProfile = 'GOLD' | 'FOREX_STOCKS' | 'CUSTOM';

export interface MtfTdiSuperTrendParams {
  profile?: StrategyProfile;
  customRuleset?: CustomPlaybookRuleset;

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
  supertrendAnchorType?: 'HL2' | 'EMA' | 'CLOSE';
  supertrendEmaPeriod?: number;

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
  macdSignalLineBias: 'BUY' | 'SELL' | 'NEUTRAL';
  macdValue: number;
  macdSignalValue: number;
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
  profile: StrategyProfile;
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
      1.0; // Commodity (Gold/Silver/Oil) / Crypto / Indices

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

      supertrendAtrPeriod: 3,
      supertrendMultiplier: 1.0,
      supertrendBarWindow: 2,
      supertrendAnchorType: 'HL2',
      supertrendEmaPeriod: 5,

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

    public resolveProfile(symbol: string): StrategyProfile {
    const params = this.params as MtfTdiSuperTrendParams;
    if (params.customRuleset) return 'CUSTOM';
    if (params.profile) return params.profile;

    const upper = symbol.toUpperCase();
    if (upper.includes('XAU') || upper.includes('XAG') || upper.includes('GOLD') || upper.includes('OIL') || this.assetClass === 'COMMODITY' || this.assetClass === 'CRYPTO') {
      return 'GOLD';
    }
    return 'FOREX_STOCKS';
  }

  public setCustomPlaybook(rawText: string, name?: string): CustomPlaybookRuleset {
    const ruleset = PlaybookParser.parse(rawText, name);
    this.setRuleset(ruleset);
    return ruleset;
  }

  public setRuleset(ruleset: CustomPlaybookRuleset | undefined): void {
    const params = this.params as MtfTdiSuperTrendParams;
    params.customRuleset = ruleset;
    params.profile = ruleset ? 'CUSTOM' : undefined;
  }

  public getRuleset(): CustomPlaybookRuleset | undefined {
    return (this.params as MtfTdiSuperTrendParams).customRuleset;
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
    const profile = this.resolveProfile(symbol);

    const d1Candles = mtfCandles['1d'] ?? [];
    const h4Candles = mtfCandles['4h'] ?? [];
    const h1Candles = mtfCandles['1h'] ?? [];
    const m15Candles = mtfCandles['15m'] ?? [];
    const m5Candles = mtfCandles['5m'] ?? [];
    const m1Candles = mtfCandles['1m'] ?? [candle];

    if (m1Candles.length < 40 || m5Candles.length < 30 || m15Candles.length < 30) {
      return null;
    }

    const stages: Record<'1d' | '4h' | '1h' | '15m' | '5m' | '1m', TimeframeConfluence> = {
      '1d': this.evaluateSingleTimeframe('1d', d1Candles),
      '4h': this.evaluateSingleTimeframe('4h', h4Candles),
      '1h': this.evaluateSingleTimeframe('1h', h1Candles),
      '15m': this.evaluateSingleTimeframe('15m', m15Candles),
      '5m': this.evaluateSingleTimeframe('5m', m5Candles),
      '1m': this.evaluateSingleTimeframe('1m', m1Candles)
    };

    // Track M1 TDI oversold / overbought memory across both profiles
    if (stages['1m'].tdiPriceLine <= params.tdiOversold) {
      state.m1TdiWasOversold = true;
    }
    if (stages['1m'].tdiPriceLine >= params.tdiOverbought) {
      state.m1TdiWasOverbought = true;
    }

    const m1AtrValues = Indicators.atr(m1Candles, params.supertrendAtrPeriod);
    const currentAtr = m1AtrValues[m1AtrValues.length - 1] || (candle.close * 0.002);

    const evalOutcome =
      profile === 'CUSTOM' && params.customRuleset
        ? this.evaluateCustomRuleset(symbol, candle, m15Candles, m5Candles, stages, state, currentAtr, params.customRuleset)
        : profile === 'GOLD'
        ? this.evaluateGoldProfile(symbol, candle, m15Candles, m5Candles, stages, state, currentAtr)
        : this.evaluateForexStocksProfile(symbol, candle, stages, state, currentAtr);

    const buyScore = Object.values(stages).filter(s => s.passedBuy).length;
    const sellScore = Object.values(stages).filter(s => s.passedSell).length;

    state.snapshot = {
      symbol,
      profile,
      timestamp: candle.timestamp,
      currentPrice: candle.close,
      m15HorizontalLine: state.m15HorizontalLine,
      m15VerticalLineTime: state.m15VerticalLineTime,
      m15AnchorDirection: state.m15AnchorDirection,
      d1Trend: evalOutcome.d1Trend,
      h4h1Aligned: evalOutcome.h4h1Aligned,
      stages,
      buyScore,
      sellScore,
      activeSetup: evalOutcome.activeSetup
    };

    if (evalOutcome.signal) {
      state.lastSignalTimestamp = candle.timestamp;
    }

    return evalOutcome.signal;
  }

  /**
   * GOLD Profile (Original Client Handwritten Playbook):
   * - D1 MACD trend -> H4/H1 follow
   * - M15 MACD twist + SuperTrend marks Vertical & Horizontal Line + TDI cross below/above Yellow
   * - M5 5-line pre-twist + SuperTrend + Close beyond M15 H-Line + TDI cross Yellow
   * - M1 MACD twist + SuperTrend + Close beyond M15 H-Line + TDI oversold/overbought cross Yellow
   * - Counter-trend NB rule (+/- 1000 points)
   */
  private evaluateGoldProfile(
    symbol: string,
    candle: Candle,
    m15Candles: Candle[],
    m5Candles: Candle[],
    stages: Record<'1d' | '4h' | '1h' | '15m' | '5m' | '1m', TimeframeConfluence>,
    state: SymbolRuntimeState,
    currentAtr: number
  ): {
    d1Trend: 'BUY' | 'SELL' | 'NEUTRAL';
    h4h1Aligned: 'BUY' | 'SELL' | 'DIVERGENT';
    activeSetup: MtfChecklistSnapshot['activeSetup'];
    signal: Signal | null;
  } {
    const params = this.params as MtfTdiSuperTrendParams;
    const d1Eval = stages['1d'];
    const h4Eval = stages['4h'];
    const h1Eval = stages['1h'];
    const m15Eval = stages['15m'];
    const m5Eval = stages['5m'];
    const m1Eval = stages['1m'];

    const d1Trend = d1Eval.macdBias;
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

    // M15 Horizontal & Vertical Reference Anchor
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

    // M5 Confirmation
    const m5Last = m5Candles[m5Candles.length - 1];
    const m5CloseAboveM15 = state.m15HorizontalLine !== null ? m5Last.close > state.m15HorizontalLine : true;
    const m5CloseBelowM15 = state.m15HorizontalLine !== null ? m5Last.close < state.m15HorizontalLine : true;

    m5Eval.passedBuy =
      (m5Eval.macdPreTwist === 'BUY' || m5Eval.macdTwist === 'BUY' || m5Eval.macdBias === 'BUY') &&
      (m5Eval.supertrendSignal === 'BUY' || m5Eval.supertrendDir === 'UP') &&
      m5CloseAboveM15 &&
      (m5Eval.tdiSignal === 'CROSS_ABOVE_YELLOW' || m5Eval.tdiPriceLine > m5Eval.tdiYellowLine);

    m5Eval.passedSell =
      (m5Eval.macdPreTwist === 'SELL' || m5Eval.macdTwist === 'SELL' || m5Eval.macdBias === 'SELL') &&
      (m5Eval.supertrendSignal === 'SELL' || m5Eval.supertrendDir === 'DOWN') &&
      m5CloseBelowM15 &&
      (m5Eval.tdiSignal === 'CROSS_BELOW_YELLOW_BEAR' || m5Eval.tdiPriceLine < m5Eval.tdiYellowLine);

    // M1 Execution
    const m1CloseAboveM15 = state.m15HorizontalLine !== null ? candle.close > state.m15HorizontalLine : true;
    const m1CloseBelowM15 = state.m15HorizontalLine !== null ? candle.close < state.m15HorizontalLine : true;
    const m1TdiCrossUpYellow = m1Eval.tdiSignal === 'CROSS_ABOVE_YELLOW' ||
      (m1Eval.tdiPriceLine > m1Eval.tdiYellowLine && m1Eval.tdiPriceLine > m1Eval.tdiSignalLine);
    const m1TdiCrossDownYellow = m1Eval.tdiSignal === 'CROSS_BELOW_YELLOW_BEAR' ||
      (m1Eval.tdiPriceLine < m1Eval.tdiYellowLine && m1Eval.tdiPriceLine < m1Eval.tdiSignalLine);

    m1Eval.passedBuy =
      (m1Eval.macdTwist === 'BUY' || m1Eval.macdBias === 'BUY') &&
      (m1Eval.supertrendSignal === 'BUY' || m1Eval.supertrendDir === 'UP') &&
      m1CloseAboveM15 &&
      state.m1TdiWasOversold &&
      m1TdiCrossUpYellow;

    m1Eval.passedSell =
      (m1Eval.macdTwist === 'SELL' || m1Eval.macdBias === 'SELL') &&
      (m1Eval.supertrendSignal === 'SELL' || m1Eval.supertrendDir === 'DOWN') &&
      m1CloseBelowM15 &&
      state.m1TdiWasOverbought &&
      m1TdiCrossDownYellow;

    let signal: Signal | null = null;
    let activeSetup: MtfChecklistSnapshot['activeSetup'] = 'NONE';

    if (params.enableTrendScalp) {
      if (d1Eval.passedBuy && h4h1Aligned === 'BUY' && m15Eval.passedBuy && m5Eval.passedBuy && m1Eval.passedBuy) {
        activeSetup = 'TREND_BUY';
        state.m1TdiWasOversold = false;
        const stopLoss = state.m15HorizontalLine
          ? Math.min(state.m15HorizontalLine - currentAtr, candle.close - currentAtr * 2)
          : candle.close - currentAtr * 2;
        const takeProfit = candle.close + Math.max(candle.close - stopLoss, currentAtr) * params.riskRewardRatio;

        signal = {
          symbol,
          assetClass: this.assetClass,
          action: 'BUY',
          confidence: 0.92,
          reason: `Gold MTF Scalp BUY [6/6]: D1/H4/H1 Bullish, M15 H-Line ${state.m15HorizontalLine?.toFixed(2)}, M5 Pre-Twist + Close Above, M1 TDI Oversold Cross Yellow`,
          targetPrice: candle.close,
          stopLoss,
          takeProfit,
          indicators: {
            profile: 'GOLD',
            d1Macd: d1Trend,
            m15HorizontalLine: state.m15HorizontalLine ?? candle.close,
            m1TdiPrice: m1Eval.tdiPriceLine,
            m1TdiYellow: m1Eval.tdiYellowLine,
            supertrend: m1Eval.supertrendDir ?? 'UP'
          },
          meta: { profile: 'GOLD', setupType: 'TREND_BUY', m15HorizontalLine: state.m15HorizontalLine }
        };
      } else if (d1Eval.passedSell && h4h1Aligned === 'SELL' && m15Eval.passedSell && m5Eval.passedSell && m1Eval.passedSell) {
        activeSetup = 'TREND_SELL';
        state.m1TdiWasOverbought = false;
        const stopLoss = state.m15HorizontalLine
          ? Math.max(state.m15HorizontalLine + currentAtr, candle.close + currentAtr * 2)
          : candle.close + currentAtr * 2;
        const takeProfit = candle.close - Math.max(stopLoss - candle.close, currentAtr) * params.riskRewardRatio;

        signal = {
          symbol,
          assetClass: this.assetClass,
          action: 'SELL',
          confidence: 0.92,
          reason: `Gold MTF Scalp SELL [6/6]: D1/H4/H1 Bearish, M15 H-Line ${state.m15HorizontalLine?.toFixed(2)}, M5 Confirm + Close Below, M1 TDI Overbought Cross Yellow`,
          targetPrice: candle.close,
          stopLoss,
          takeProfit,
          indicators: {
            profile: 'GOLD',
            d1Macd: d1Trend,
            m15HorizontalLine: state.m15HorizontalLine ?? candle.close,
            m1TdiPrice: m1Eval.tdiPriceLine,
            m1TdiYellow: m1Eval.tdiYellowLine,
            supertrend: m1Eval.supertrendDir ?? 'DOWN'
          },
          meta: { profile: 'GOLD', setupType: 'TREND_SELL', m15HorizontalLine: state.m15HorizontalLine }
        };
      }
    }

    // Counter-Trend NB Rule (+/- 1000 points) for Gold
    if (!signal && params.enableCounterTrendScalp) {
      const targetOffset = params.counterTrendTargetPoints * params.pointSize;

      if (m1Eval.tdiPriceLine >= params.tdiOverbought && m1Eval.supertrendDir === 'UP' && m1Eval.tdiPriceLine < m1Eval.tdiSignalLine) {
        activeSetup = 'COUNTER_SELL';
        signal = {
          symbol,
          assetClass: this.assetClass,
          action: 'SELL',
          confidence: 0.72,
          reason: `Gold Counter-Trend Scalp SELL (NB Rule): M1 TDI Overbought (${m1Eval.tdiPriceLine.toFixed(1)}) during SuperTrend BUY, targeting ±${params.counterTrendTargetPoints} pts`,
          targetPrice: candle.close,
          stopLoss: candle.close + currentAtr * 2,
          takeProfit: Math.max(0.0001, candle.close - targetOffset),
          indicators: { profile: 'GOLD', m1TdiPrice: m1Eval.tdiPriceLine, targetPoints: params.counterTrendTargetPoints },
          meta: { profile: 'GOLD', setupType: 'COUNTER_TREND_1000PT', m15HorizontalLine: state.m15HorizontalLine }
        };
      } else if (m1Eval.tdiPriceLine <= params.tdiOversold && m1Eval.supertrendSignal === 'BUY') {
        activeSetup = 'COUNTER_BUY';
        signal = {
          symbol,
          assetClass: this.assetClass,
          action: 'BUY',
          confidence: 0.72,
          reason: `Gold Counter-Trend Scalp BUY (NB Rule): M1 TDI Oversold (${m1Eval.tdiPriceLine.toFixed(1)}) + SuperTrend BUY, targeting ±${params.counterTrendTargetPoints} pts`,
          targetPrice: candle.close,
          stopLoss: Math.max(0.0001, candle.close - currentAtr * 2),
          takeProfit: candle.close + targetOffset,
          indicators: { profile: 'GOLD', m1TdiPrice: m1Eval.tdiPriceLine, targetPoints: params.counterTrendTargetPoints },
          meta: { profile: 'GOLD', setupType: 'COUNTER_TREND_1000PT', m15HorizontalLine: state.m15HorizontalLine }
        };
      }
    }

    return { d1Trend, h4h1Aligned, activeSetup, signal };
  }

  /**
   * FOREX & STOCKS Profile:
   * BUY:
   *  - D1: MACD signal line BUY with histogram below zero (< 0), SuperTrend BUY
   *  - H4, H1: SuperTrend BUY, MACD signal BUY
   *  - M15: MACD twist bottom->top BUY, SuperTrend BUY
   *  - M5: MACD signal line BUY or twists, SuperTrend BUY
   *  - M1: MACD twist, SuperTrend BUY, TDI overbought -> green line cross over yellow line -> Entry
   * SELL:
   *  - D1: MACD signal line SELL with histogram above zero (> 0)
   *  - H4, H1: SuperTrend SELL, MACD signal SELL
   *  - M15: MACD signal line SELL, SuperTrend SELL
   *  - M5: MACD signal line SELL, SuperTrend SELL
   *  - M1: MACD signal line SELL or twists, SuperTrend SELL, TDI oversold -> crossover yellow line -> Entry
   */
  private evaluateForexStocksProfile(
    symbol: string,
    candle: Candle,
    stages: Record<'1d' | '4h' | '1h' | '15m' | '5m' | '1m', TimeframeConfluence>,
    state: SymbolRuntimeState,
    currentAtr: number
  ): {
    d1Trend: 'BUY' | 'SELL' | 'NEUTRAL';
    h4h1Aligned: 'BUY' | 'SELL' | 'DIVERGENT';
    activeSetup: MtfChecklistSnapshot['activeSetup'];
    signal: Signal | null;
  } {
    const params = this.params as MtfTdiSuperTrendParams;
    const d1Eval = stages['1d'];
    const h4Eval = stages['4h'];
    const h1Eval = stages['1h'];
    const m15Eval = stages['15m'];
    const m5Eval = stages['5m'];
    const m1Eval = stages['1m'];

    // D1 Rules
    d1Eval.passedBuy =
      d1Eval.macdSignalLineBias === 'BUY' &&
      d1Eval.macdValue < 0 &&
      (d1Eval.supertrendDir === 'UP' || d1Eval.supertrendSignal === 'BUY');

    d1Eval.passedSell =
      d1Eval.macdSignalLineBias === 'SELL' &&
      d1Eval.macdValue > 0;

    const d1Trend: 'BUY' | 'SELL' | 'NEUTRAL' =
      d1Eval.passedBuy ? 'BUY' :
      d1Eval.passedSell ? 'SELL' :
      'NEUTRAL';

    // H4 & H1 Rules: SuperTrend + MACD signal aligned
    h4Eval.passedBuy =
      (h4Eval.supertrendDir === 'UP' || h4Eval.supertrendSignal === 'BUY') &&
      (h4Eval.macdSignalLineBias === 'BUY' || h4Eval.macdTwist === 'BUY');
    h1Eval.passedBuy =
      (h1Eval.supertrendDir === 'UP' || h1Eval.supertrendSignal === 'BUY') &&
      (h1Eval.macdSignalLineBias === 'BUY' || h1Eval.macdTwist === 'BUY');

    h4Eval.passedSell =
      (h4Eval.supertrendDir === 'DOWN' || h4Eval.supertrendSignal === 'SELL') &&
      (h4Eval.macdSignalLineBias === 'SELL' || h4Eval.macdTwist === 'SELL');
    h1Eval.passedSell =
      (h1Eval.supertrendDir === 'DOWN' || h1Eval.supertrendSignal === 'SELL') &&
      (h1Eval.macdSignalLineBias === 'SELL' || h1Eval.macdTwist === 'SELL');

    const h4h1Aligned: 'BUY' | 'SELL' | 'DIVERGENT' =
      (d1Trend === 'BUY' && h4Eval.passedBuy && h1Eval.passedBuy) ? 'BUY' :
      (d1Trend === 'SELL' && h4Eval.passedSell && h1Eval.passedSell) ? 'SELL' :
      'DIVERGENT';

    // M15 Rules
    m15Eval.passedBuy =
      (m15Eval.macdTwist === 'BUY' || m15Eval.macdSignalLineBias === 'BUY') &&
      (m15Eval.supertrendDir === 'UP' || m15Eval.supertrendSignal === 'BUY');
    m15Eval.passedSell =
      (m15Eval.macdSignalLineBias === 'SELL' || m15Eval.macdTwist === 'SELL') &&
      (m15Eval.supertrendDir === 'DOWN' || m15Eval.supertrendSignal === 'SELL');

    // M5 Rules
    m5Eval.passedBuy =
      (m5Eval.macdSignalLineBias === 'BUY' || m5Eval.macdTwist === 'BUY') &&
      (m5Eval.supertrendDir === 'UP' || m5Eval.supertrendSignal === 'BUY');
    m5Eval.passedSell =
      (m5Eval.macdSignalLineBias === 'SELL' || m5Eval.macdTwist === 'SELL') &&
      (m5Eval.supertrendDir === 'DOWN' || m5Eval.supertrendSignal === 'SELL');

    // M1 Entry Rules:
    // BUY: M1 MACD twist + SuperTrend BUY + TDI overbought -> green line cross over yellow line
    // SELL: M1 MACD signal line sell or twists + SuperTrend SELL + TDI oversold -> green line crossover yellow line
    const m1TdiCrossAboveYellow =
      m1Eval.tdiSignal === 'CROSS_ABOVE_YELLOW' ||
      m1Eval.tdiPriceLine > m1Eval.tdiYellowLine;
    const m1TdiCrossBelowYellow =
      m1Eval.tdiSignal === 'CROSS_BELOW_YELLOW_BEAR' ||
      m1Eval.tdiPriceLine < m1Eval.tdiYellowLine;

    m1Eval.passedBuy =
      m1Eval.macdTwist === 'BUY' &&
      (m1Eval.supertrendDir === 'UP' || m1Eval.supertrendSignal === 'BUY') &&
      state.m1TdiWasOverbought &&
      m1TdiCrossAboveYellow;

    m1Eval.passedSell =
      (m1Eval.macdSignalLineBias === 'SELL' || m1Eval.macdTwist === 'SELL') &&
      (m1Eval.supertrendDir === 'DOWN' || m1Eval.supertrendSignal === 'SELL') &&
      state.m1TdiWasOversold &&
      m1TdiCrossBelowYellow;

    let signal: Signal | null = null;
    let activeSetup: MtfChecklistSnapshot['activeSetup'] = 'NONE';

    if (params.enableTrendScalp) {
      if (d1Eval.passedBuy && h4h1Aligned === 'BUY' && m15Eval.passedBuy && m5Eval.passedBuy && m1Eval.passedBuy) {
        activeSetup = 'TREND_BUY';
        state.m1TdiWasOverbought = false;
        const stopLoss = Math.max(0.0001, candle.close - currentAtr * 2);
        const takeProfit = candle.close + currentAtr * 2 * params.riskRewardRatio;

        signal = {
          symbol,
          assetClass: this.assetClass,
          action: 'BUY',
          confidence: 0.90,
          reason: `Forex/Stocks MTF BUY [6/6]: D1 MACD Buy (Hist < 0) + ST BUY, H4/H1/M15/M5 Aligned, M1 Twist + TDI Overbought Green Cross Yellow`,
          targetPrice: candle.close,
          stopLoss,
          takeProfit,
          indicators: {
            profile: 'FOREX_STOCKS',
            d1MacdHist: Number(d1Eval.macdValue.toFixed(5)),
            m1TdiPrice: m1Eval.tdiPriceLine,
            m1TdiYellow: m1Eval.tdiYellowLine,
            supertrend: m1Eval.supertrendDir ?? 'UP'
          },
          meta: { profile: 'FOREX_STOCKS', setupType: 'TREND_BUY', score: '6/6' }
        };
      } else if (d1Eval.passedSell && h4h1Aligned === 'SELL' && m15Eval.passedSell && m5Eval.passedSell && m1Eval.passedSell) {
        activeSetup = 'TREND_SELL';
        state.m1TdiWasOversold = false;
        const stopLoss = candle.close + currentAtr * 2;
        const takeProfit = Math.max(0.0001, candle.close - currentAtr * 2 * params.riskRewardRatio);

        signal = {
          symbol,
          assetClass: this.assetClass,
          action: 'SELL',
          confidence: 0.90,
          reason: `Forex/Stocks MTF SELL [6/6]: D1 MACD Sell (Hist > 0), H4/H1/M15/M5 ST+MACD Sell, M1 TDI Oversold Cross Yellow`,
          targetPrice: candle.close,
          stopLoss,
          takeProfit,
          indicators: {
            profile: 'FOREX_STOCKS',
            d1MacdHist: Number(d1Eval.macdValue.toFixed(5)),
            m1TdiPrice: m1Eval.tdiPriceLine,
            m1TdiYellow: m1Eval.tdiYellowLine,
            supertrend: m1Eval.supertrendDir ?? 'DOWN'
          },
          meta: { profile: 'FOREX_STOCKS', setupType: 'TREND_SELL', score: '6/6' }
        };
      }
    }

    return { d1Trend, h4h1Aligned, activeSetup, signal };
  }

  /**
   * Dynamic evaluator for user-entered Custom Playbooks parsed via PlaybookParser.
   */
  private evaluateCustomRuleset(
    symbol: string,
    candle: Candle,
    m15Candles: Candle[],
    m5Candles: Candle[],
    stages: Record<'1d' | '4h' | '1h' | '15m' | '5m' | '1m', TimeframeConfluence>,
    state: SymbolRuntimeState,
    currentAtr: number,
    ruleset: CustomPlaybookRuleset
  ): {
    d1Trend: 'BUY' | 'SELL' | 'NEUTRAL';
    h4h1Aligned: 'BUY' | 'SELL' | 'DIVERGENT';
    activeSetup: MtfChecklistSnapshot['activeSetup'];
    signal: Signal | null;
  } {
    const params = this.params as MtfTdiSuperTrendParams;
    const tfs: Array<'1d' | '4h' | '1h' | '15m' | '5m' | '1m'> = ['1d', '4h', '1h', '15m', '5m', '1m'];

    const m15Last = m15Candles[m15Candles.length - 1];
    const m5Last = m5Candles[m5Candles.length - 1];

    // If M15 horizontal line marking is requested on either side, maintain anchor when M15 SuperTrend aligns
    const markM15 = ruleset.buy['15m'].horizontalLine === 'MARK' || ruleset.sell['15m'].horizontalLine === 'MARK';
    if (markM15) {
      const m15Eval = stages['15m'];
      if (m15Eval.supertrendSignal === 'BUY') {
        state.m15HorizontalLine = m15Last.close;
        state.m15VerticalLineTime = m15Last.timestamp;
        state.m15AnchorDirection = 'BUY';
      } else if (m15Eval.supertrendSignal === 'SELL') {
        state.m15HorizontalLine = m15Last.close;
        state.m15VerticalLineTime = m15Last.timestamp;
        state.m15AnchorDirection = 'SELL';
      } else if (state.m15HorizontalLine === null && m15Eval.supertrendDir) {
        state.m15HorizontalLine = m15Last.close;
        state.m15VerticalLineTime = m15Last.timestamp;
        state.m15AnchorDirection = m15Eval.supertrendDir === 'UP' ? 'BUY' : 'SELL';
      }
    }

    const checkTfRule = (
      tf: '1d' | '4h' | '1h' | '15m' | '5m' | '1m',
      spec: TimeframeRuleSpec,
      side: 'BUY' | 'SELL'
    ): boolean => {
      if (!spec.enabled) return true;
      const ev = stages[tf];

      // 1. MACD rule check
      let macdOk = true;
      switch (spec.macd) {
        case 'SIGNAL_BUY':
          macdOk = ev.macdSignalLineBias === 'BUY' || ev.macdTwist === 'BUY';
          break;
        case 'SIGNAL_SELL':
          macdOk = ev.macdSignalLineBias === 'SELL' || ev.macdTwist === 'SELL';
          break;
        case 'TWIST_BUY':
          macdOk = ev.macdTwist === 'BUY';
          break;
        case 'TWIST_SELL':
          macdOk = ev.macdTwist === 'SELL';
          break;
        case 'SIGNAL_OR_TWIST_BUY':
          macdOk = ev.macdSignalLineBias === 'BUY' || ev.macdTwist === 'BUY';
          break;
        case 'SIGNAL_OR_TWIST_SELL':
          macdOk = ev.macdSignalLineBias === 'SELL' || ev.macdTwist === 'SELL';
          break;
        case 'PRE_TWIST_BUY':
          macdOk = ev.macdPreTwist === 'BUY' || ev.macdTwist === 'BUY' || ev.macdSignalLineBias === 'BUY';
          break;
        case 'PRE_TWIST_SELL':
          macdOk = ev.macdPreTwist === 'SELL' || ev.macdTwist === 'SELL' || ev.macdSignalLineBias === 'SELL';
          break;
      }

      if (spec.histogramZone === 'BELOW_ZERO' && ev.macdValue >= 0) macdOk = false;
      if (spec.histogramZone === 'ABOVE_ZERO' && ev.macdValue <= 0) macdOk = false;

      // 2. SuperTrend rule check
      let stOk = true;
      if (spec.supertrend === 'BUY') {
        stOk = ev.supertrendDir === 'UP' || ev.supertrendSignal === 'BUY';
      } else if (spec.supertrend === 'SELL') {
        stOk = ev.supertrendDir === 'DOWN' || ev.supertrendSignal === 'SELL';
      }

      // 3. M15 Horizontal Line check
      let hLineOk = true;
      const refClose = tf === '5m' ? m5Last.close : candle.close;
      if (spec.horizontalLine === 'CLOSE_ABOVE' && state.m15HorizontalLine !== null) {
        hLineOk = refClose > state.m15HorizontalLine;
      } else if (spec.horizontalLine === 'CLOSE_BELOW' && state.m15HorizontalLine !== null) {
        hLineOk = refClose < state.m15HorizontalLine;
      }

      // 4. TDI rule check
      let tdiOk = true;
      switch (spec.tdi) {
        case 'OVERBOUGHT_CROSS_YELLOW_BUY':
          tdiOk = state.m1TdiWasOverbought && (ev.tdiSignal === 'CROSS_ABOVE_YELLOW' || ev.tdiPriceLine > ev.tdiYellowLine);
          break;
        case 'OVERSOLD_CROSS_YELLOW_BUY':
          tdiOk = state.m1TdiWasOversold && (ev.tdiSignal === 'CROSS_ABOVE_YELLOW' || ev.tdiPriceLine > ev.tdiYellowLine);
          break;
        case 'OVERSOLD_CROSS_YELLOW_SELL':
          tdiOk = state.m1TdiWasOversold && (ev.tdiSignal === 'CROSS_BELOW_YELLOW_BEAR' || ev.tdiPriceLine < ev.tdiYellowLine);
          break;
        case 'OVERBOUGHT_CROSS_YELLOW_SELL':
          tdiOk = state.m1TdiWasOverbought && (ev.tdiSignal === 'CROSS_BELOW_YELLOW_BEAR' || ev.tdiPriceLine < ev.tdiYellowLine);
          break;
        case 'CROSS_BELOW_YELLOW':
          tdiOk = ev.tdiSignal === 'CROSS_BELOW_YELLOW' || ev.tdiPriceLine <= ev.tdiYellowLine + 5;
          break;
        case 'CROSS_ABOVE_YELLOW':
          tdiOk = ev.tdiSignal === 'CROSS_ABOVE_YELLOW_BEAR' || ev.tdiPriceLine >= ev.tdiYellowLine - 5;
          break;
        case 'CROSS_YELLOW':
          tdiOk = side === 'BUY'
            ? (ev.tdiSignal === 'CROSS_ABOVE_YELLOW' || ev.tdiPriceLine > ev.tdiYellowLine)
            : (ev.tdiSignal === 'CROSS_BELOW_YELLOW_BEAR' || ev.tdiPriceLine < ev.tdiYellowLine);
          break;
      }

      return macdOk && stOk && hLineOk && tdiOk;
    };

    for (const tf of tfs) {
      stages[tf].passedBuy = checkTfRule(tf, ruleset.buy[tf], 'BUY');
      stages[tf].passedSell = checkTfRule(tf, ruleset.sell[tf], 'SELL');
    }

    const d1Trend: 'BUY' | 'SELL' | 'NEUTRAL' =
      stages['1d'].passedBuy ? 'BUY' :
      stages['1d'].passedSell ? 'SELL' :
      'NEUTRAL';

    const h4h1Aligned: 'BUY' | 'SELL' | 'DIVERGENT' =
      (d1Trend === 'BUY' && stages['4h'].passedBuy && stages['1h'].passedBuy) ? 'BUY' :
      (d1Trend === 'SELL' && stages['4h'].passedSell && stages['1h'].passedSell) ? 'SELL' :
      'DIVERGENT';

    const allBuyPass = tfs.every(tf => stages[tf].passedBuy) && tfs.some(tf => ruleset.buy[tf].enabled);
    const allSellPass = tfs.every(tf => stages[tf].passedSell) && tfs.some(tf => ruleset.sell[tf].enabled);

    let signal: Signal | null = null;
    let activeSetup: MtfChecklistSnapshot['activeSetup'] = 'NONE';

    if (params.enableTrendScalp) {
      if (allBuyPass) {
        activeSetup = 'TREND_BUY';
        state.m1TdiWasOversold = false;
        state.m1TdiWasOverbought = false;
        const stopLoss = Math.max(0.0001, candle.close - currentAtr * 2);
        const takeProfit = candle.close + currentAtr * 2 * params.riskRewardRatio;

        signal = {
          symbol,
          assetClass: this.assetClass,
          action: 'BUY',
          confidence: 0.90,
          reason: `Custom Playbook BUY (${ruleset.name}): All configured D1→M1 rules matched`,
          targetPrice: candle.close,
          stopLoss,
          takeProfit,
          indicators: {
            profile: 'CUSTOM',
            playbook: ruleset.name,
            d1MacdHist: Number(stages['1d'].macdValue.toFixed(5)),
            m1TdiPrice: stages['1m'].tdiPriceLine,
            m1TdiYellow: stages['1m'].tdiYellowLine
          },
          meta: { profile: 'CUSTOM', playbook: ruleset.name, setupType: 'TREND_BUY' }
        };
      } else if (allSellPass) {
        activeSetup = 'TREND_SELL';
        state.m1TdiWasOversold = false;
        state.m1TdiWasOverbought = false;
        const stopLoss = candle.close + currentAtr * 2;
        const takeProfit = Math.max(0.0001, candle.close - currentAtr * 2 * params.riskRewardRatio);

        signal = {
          symbol,
          assetClass: this.assetClass,
          action: 'SELL',
          confidence: 0.90,
          reason: `Custom Playbook SELL (${ruleset.name}): All configured D1→M1 rules matched`,
          targetPrice: candle.close,
          stopLoss,
          takeProfit,
          indicators: {
            profile: 'CUSTOM',
            playbook: ruleset.name,
            d1MacdHist: Number(stages['1d'].macdValue.toFixed(5)),
            m1TdiPrice: stages['1m'].tdiPriceLine,
            m1TdiYellow: stages['1m'].tdiYellowLine
          },
          meta: { profile: 'CUSTOM', playbook: ruleset.name, setupType: 'TREND_SELL' }
        };
      }
    }

    if (!signal && ruleset.counterTrendEnabled) {
      const targetOffset = ruleset.counterTrendTargetPoints * params.pointSize;
      const m1Eval = stages['1m'];
      if (m1Eval.tdiPriceLine >= params.tdiOverbought && m1Eval.supertrendDir === 'UP' && m1Eval.tdiPriceLine < m1Eval.tdiSignalLine) {
        activeSetup = 'COUNTER_SELL';
        signal = {
          symbol,
          assetClass: this.assetClass,
          action: 'SELL',
          confidence: 0.72,
          reason: `Custom Playbook Counter-Trend SELL (±${ruleset.counterTrendTargetPoints} pts)`,
          targetPrice: candle.close,
          stopLoss: candle.close + currentAtr * 2,
          takeProfit: Math.max(0.0001, candle.close - targetOffset),
          meta: { profile: 'CUSTOM', setupType: 'COUNTER_TREND' }
        };
      } else if (m1Eval.tdiPriceLine <= params.tdiOversold && m1Eval.supertrendSignal === 'BUY') {
        activeSetup = 'COUNTER_BUY';
        signal = {
          symbol,
          assetClass: this.assetClass,
          action: 'BUY',
          confidence: 0.72,
          reason: `Custom Playbook Counter-Trend BUY (±${ruleset.counterTrendTargetPoints} pts)`,
          targetPrice: candle.close,
          stopLoss: Math.max(0.0001, candle.close - currentAtr * 2),
          takeProfit: candle.close + targetOffset,
          meta: { profile: 'CUSTOM', setupType: 'COUNTER_TREND' }
        };
      }
    }

    return { d1Trend, h4h1Aligned, activeSetup, signal };
  }

  private evaluateSingleTimeframe(timeframe: TimeFrame, candles: Candle[]): TimeframeConfluence {
    const params = this.params as MtfTdiSuperTrendParams;

    if (candles.length < 30) {
      return {
        timeframe,
        macdBias: 'NEUTRAL',
        macdSignalLineBias: 'NEUTRAL',
        macdValue: 0,
        macdSignalValue: 0,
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
    const st = Indicators.supertrend(
      candles,
      params.supertrendAtrPeriod,
      params.supertrendMultiplier,
      params.supertrendAnchorType ?? 'HL2',
      params.supertrendEmaPeriod ?? 5
    );

    const n = candles.length - 1;
    const currMacd = macd.macdLine[n];
    const prevMacd = macd.macdLine[n - 1];
    const currSig = macd.signalLine[n];

    let macdSignalLineBias: 'BUY' | 'SELL' | 'NEUTRAL' = 'NEUTRAL';
    if (!isNaN(currMacd) && !isNaN(currSig)) {
      if (currMacd > currSig) macdSignalLineBias = 'BUY';
      else if (currMacd < currSig) macdSignalLineBias = 'SELL';
    }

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
        tdiSignal = 'CROSS_BELOW_YELLOW';
      } else if (prevPriceLine >= prevSignalLine && currPriceLine < currSignalLine && currPriceLine > currYellow) {
        tdiSignal = 'CROSS_ABOVE_YELLOW_BEAR';
      } else if (currPriceLine <= params.tdiOversold) {
        tdiSignal = 'OVERSOLD';
      } else if (currPriceLine >= params.tdiOverbought) {
        tdiSignal = 'OVERBOUGHT';
      }
    }

    return {
      timeframe,
      macdBias,
      macdSignalLineBias,
      macdValue: Number((currMacd || 0).toFixed(6)),
      macdSignalValue: Number((currSig || 0).toFixed(6)),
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
      notes: `MACD:${macdSignalLineBias}(${currMacd >= 0 ? '>0' : '<0'})${macdTwist ? `(Twist:${macdTwist})` : ''} | ST:${st.direction[n] ?? 'N/A'} | TDI:${tdiSignal}`
    };
  }
}
