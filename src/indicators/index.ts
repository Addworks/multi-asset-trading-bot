import { Candle } from '../core/types.js';

export class Indicators {
  private static cache = new Map<string, { length: number; lastValue: number; data: any }>();

  private static getCacheKey(name: string, args: any[], valuesLength: number): string {
    return `${name}:${JSON.stringify(args)}:${valuesLength}`;
  }
  /**
   * Simple Moving Average (SMA)
   */
  public static sma(values: number[], period: number): number[] {
    const result: number[] = [];
    for (let i = 0; i < values.length; i++) {
      if (i < period - 1) {
        result.push(NaN);
        continue;
      }
      let sum = 0;
      for (let j = 0; j < period; j++) {
        sum += values[i - j];
      }
      result.push(sum / period);
    }
    return result;
  }

  /**
   * Exponential Moving Average (EMA)
   */
  public static ema(values: number[], period: number): number[] {
    const result: number[] = [];
    const multiplier = 2 / (period + 1);

    // Initial SMA for first EMA seed
    let initialSum = 0;
    for (let i = 0; i < values.length; i++) {
      if (i < period - 1) {
        result.push(NaN);
        initialSum += values[i];
      } else if (i === period - 1) {
        initialSum += values[i];
        const initialSma = initialSum / period;
        result.push(initialSma);
      } else {
        const currentEma = (values[i] - result[i - 1]) * multiplier + result[i - 1];
        result.push(currentEma);
      }
    }
    return result;
  }

  /**
   * Relative Strength Index (RSI) - Wilder's Smoothing
   */
  public static rsi(values: number[], period: number = 14): number[] {
    const result: number[] = [];
    if (values.length < period + 1) {
      return values.map(() => NaN);
    }

    let gains: number[] = [];
    let losses: number[] = [];

    for (let i = 1; i < values.length; i++) {
      const diff = values[i] - values[i - 1];
      gains.push(Math.max(0, diff));
      losses.push(Math.max(0, -diff));
    }

    // First average gain and loss
    let avgGain = gains.slice(0, period).reduce((a, b) => a + b, 0) / period;
    let avgLoss = losses.slice(0, period).reduce((a, b) => a + b, 0) / period;

    for (let i = 0; i < period; i++) {
      result.push(NaN);
    }

    let rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
    result.push(100 - (100 / (1 + rs)));

    for (let i = period; i < gains.length; i++) {
      avgGain = (avgGain * (period - 1) + gains[i]) / period;
      avgLoss = (avgLoss * (period - 1) + losses[i]) / period;
      rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
      result.push(100 - (100 / (1 + rs)));
    }

    return result;
  }

  /**
   * Average True Range (ATR)
   */
  public static atr(candles: Candle[], period: number = 14): number[] {
    if (candles.length === 0) return [];

    const trueRanges: number[] = [candles[0].high - candles[0].low];

    for (let i = 1; i < candles.length; i++) {
      const high = candles[i].high;
      const low = candles[i].low;
      const prevClose = candles[i - 1].close;

      const tr = Math.max(
        high - low,
        Math.abs(high - prevClose),
        Math.abs(low - prevClose)
      );
      trueRanges.push(tr);
    }

    // Wilder's smoothed ATR
    const result: number[] = [];
    let initialSum = 0;

    for (let i = 0; i < trueRanges.length; i++) {
      if (i < period - 1) {
        result.push(NaN);
        initialSum += trueRanges[i];
      } else if (i === period - 1) {
        initialSum += trueRanges[i];
        result.push(initialSum / period);
      } else {
        const prevAtr = result[i - 1];
        const currentAtr = (prevAtr * (period - 1) + trueRanges[i]) / period;
        result.push(currentAtr);
      }
    }

    return result;
  }

  /**
   * Bollinger Bands (BBands)
   */
  public static bollingerBands(
    values: number[],
    period: number = 20,
    stdDevMultiplier: number = 2
  ): { upper: number[]; middle: number[]; lower: number[] } {
    const middle = Indicators.sma(values, period);
    const upper: number[] = [];
    const lower: number[] = [];

    for (let i = 0; i < values.length; i++) {
      if (i < period - 1) {
        upper.push(NaN);
        lower.push(NaN);
        continue;
      }

      let sumSquareDiff = 0;
      const mean = middle[i];
      for (let j = 0; j < period; j++) {
        sumSquareDiff += Math.pow(values[i - j] - mean, 2);
      }
      const stdDev = Math.sqrt(sumSquareDiff / period);
      upper.push(mean + stdDevMultiplier * stdDev);
      lower.push(mean - stdDevMultiplier * stdDev);
    }

    return { upper, middle, lower };
  }

  /**
   * MACD (Moving Average Convergence Divergence)
   * Supports both EMA signal (standard) and SMA signal (MT5 MACD.mq5 specification)
   */
  public static macd(
    values: number[],
    fastPeriod: number = 12,
    slowPeriod: number = 26,
    signalPeriod: number = 9,
    signalType: 'EMA' | 'SMA' = 'EMA'
  ): { macdLine: number[]; signalLine: number[]; histogram: number[] } {
    const fastEma = Indicators.ema(values, fastPeriod);
    const slowEma = Indicators.ema(values, slowPeriod);

    const macdLine: number[] = [];
    for (let i = 0; i < values.length; i++) {
      if (isNaN(fastEma[i]) || isNaN(slowEma[i])) {
        macdLine.push(NaN);
      } else {
        macdLine.push(fastEma[i] - slowEma[i]);
      }
    }

    // Filter valid macdLine numbers for calculating signal line
    const firstValidIdx = macdLine.findIndex(v => !isNaN(v));
    if (firstValidIdx === -1) {
      return {
        macdLine,
        signalLine: values.map(() => NaN),
        histogram: values.map(() => NaN)
      };
    }

    const validMacd = macdLine.slice(firstValidIdx);
    const validSignal = signalType === 'SMA'
      ? Indicators.sma(validMacd, signalPeriod)
      : Indicators.ema(validMacd, signalPeriod);

    const signalLine: number[] = new Array(firstValidIdx).fill(NaN).concat(validSignal);
    const histogram: number[] = [];

    for (let i = 0; i < values.length; i++) {
      if (isNaN(macdLine[i]) || isNaN(signalLine[i])) {
        histogram.push(NaN);
      } else {
        histogram.push(macdLine[i] - signalLine[i]);
      }
    }

    return { macdLine, signalLine, histogram };
  }

  /**
   * Traders Dynamic Index (TDI) - TFLab MT5 Specification
   * Green Line: RSI Price Line (fast SMA of RSI)
   * Red Line: Trade Signal Line (slow SMA of RSI)
   * Yellow Line: Market Base Line (SMA of RSI)
   * Blue Lines: Volatility Bands (Bollinger Bands of RSI)
   */
  public static tdi(
    values: number[],
    rsiPeriod: number = 13,
    priceLinePeriod: number = 2,
    tradeSignalPeriod: number = 7,
    volatilityBandPeriod: number = 34,
    volatilityBandStdDev: number = 1.6185
  ): {
    rsi: number[];
    priceLine: number[];
    tradeSignalLine: number[];
    marketBaseLine: number[];
    upperBand: number[];
    lowerBand: number[];
  } {
    const rsi = Indicators.rsi(values, rsiPeriod);
    const firstValidIdx = rsi.findIndex(v => !isNaN(v));

    if (firstValidIdx === -1) {
      const nanArr = values.map(() => NaN);
      return {
        rsi,
        priceLine: [...nanArr],
        tradeSignalLine: [...nanArr],
        marketBaseLine: [...nanArr],
        upperBand: [...nanArr],
        lowerBand: [...nanArr]
      };
    }

    const validRsi = rsi.slice(firstValidIdx);
    const pad = new Array(firstValidIdx).fill(NaN);

    const priceLine = pad.concat(Indicators.sma(validRsi, priceLinePeriod));
    const tradeSignalLine = pad.concat(Indicators.sma(validRsi, tradeSignalPeriod));
    const bands = Indicators.bollingerBands(validRsi, volatilityBandPeriod, volatilityBandStdDev);

    return {
      rsi,
      priceLine,
      tradeSignalLine,
      marketBaseLine: pad.concat(bands.middle),
      upperBand: pad.concat(bands.upper),
      lowerBand: pad.concat(bands.lower)
    };
  }

  /**
   * SuperTrend Plus - TFLab MT5 Specification
   * Tracks dynamic ATR trailing support/resistance bands and directional flip signals.
   * Supports custom anchor baselines ('HL2' | 'EMA' | 'CLOSE') to bring trailing lines closer to price/moving averages.
   */
  public static supertrend(
    candles: Candle[],
    atrPeriod: number = 3,
    multiplier: number = 1.0,
    anchorType: 'HL2' | 'EMA' | 'CLOSE' = 'HL2',
    emaPeriod: number = 5
  ): {
    value: number[];
    direction: Array<'UP' | 'DOWN' | null>;
    signal: Array<'BUY' | 'SELL' | null>;
    upperBand: number[];
    lowerBand: number[];
  } {
    const len = candles.length;
    if (len === 0) {
      return { value: [], direction: [], signal: [], upperBand: [], lowerBand: [] };
    }

    const atrValues = Indicators.atr(candles, atrPeriod);
    const closes = candles.map(c => c.close);
    const emaValues = anchorType === 'EMA' ? Indicators.ema(closes, emaPeriod) : [];

    const finalUpperBand: number[] = new Array(len).fill(NaN);
    const finalLowerBand: number[] = new Array(len).fill(NaN);
    const value: number[] = new Array(len).fill(NaN);
    const direction: Array<'UP' | 'DOWN' | null> = new Array(len).fill(null);
    const signal: Array<'BUY' | 'SELL' | null> = new Array(len).fill(null);

    for (let i = 0; i < len; i++) {
      const atr = atrValues[i];
      if (isNaN(atr)) continue;

      let basePrice: number;
      if (anchorType === 'EMA') {
        basePrice = isNaN(emaValues[i]) ? candles[i].close : emaValues[i];
      } else if (anchorType === 'CLOSE') {
        basePrice = candles[i].close;
      } else {
        basePrice = (candles[i].high + candles[i].low) / 2;
      }

      const basicUpper = basePrice + multiplier * atr;
      const basicLower = basePrice - multiplier * atr;

      if (i === 0 || isNaN(finalUpperBand[i - 1])) {
        finalUpperBand[i] = basicUpper;
        finalLowerBand[i] = basicLower;
        direction[i] = candles[i].close >= basePrice ? 'UP' : 'DOWN';
        value[i] = direction[i] === 'UP' ? finalLowerBand[i] : finalUpperBand[i];
        continue;
      }

      const prevClose = candles[i - 1].close;
      finalUpperBand[i] =
        basicUpper < finalUpperBand[i - 1] || prevClose > finalUpperBand[i - 1]
          ? basicUpper
          : finalUpperBand[i - 1];

      finalLowerBand[i] =
        basicLower > finalLowerBand[i - 1] || prevClose < finalLowerBand[i - 1]
          ? basicLower
          : finalLowerBand[i - 1];

      const prevDir = direction[i - 1];
      let currDir: 'UP' | 'DOWN';

      if (prevDir === 'UP') {
        currDir = candles[i].close < finalLowerBand[i] ? 'DOWN' : 'UP';
      } else {
        currDir = candles[i].close > finalUpperBand[i] ? 'UP' : 'DOWN';
      }

      direction[i] = currDir;
      value[i] = currDir === 'UP' ? finalLowerBand[i] : finalUpperBand[i];

      if (prevDir && currDir !== prevDir) {
        signal[i] = currDir === 'UP' ? 'BUY' : 'SELL';
      }
    }

    return { value, direction, signal, upperBand: finalUpperBand, lowerBand: finalLowerBand };
  }
}
