import { Candle, TimeFrame } from './types.js';

export type MtfCandleMap = Partial<Record<TimeFrame, Candle[]>>;

const TIMEFRAME_MS: Record<TimeFrame, number> = {
  '1m': 60 * 1000,
  '5m': 5 * 60 * 1000,
  '15m': 15 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '4h': 4 * 60 * 60 * 1000,
  '1d': 24 * 60 * 60 * 1000
};

export class TimeframeAggregator {
  /**
   * Resample lower-timeframe candles into a higher timeframe bucket.
   */
  public static resample(candles: Candle[], targetTf: TimeFrame): Candle[] {
    if (candles.length === 0) return [];
    const bucketMs = TIMEFRAME_MS[targetTf];
    const aggregated: Candle[] = [];

    let currentBucketStart = Math.floor(candles[0].timestamp / bucketMs) * bucketMs;
    let working: Candle = {
      timestamp: currentBucketStart,
      open: candles[0].open,
      high: candles[0].high,
      low: candles[0].low,
      close: candles[0].close,
      volume: candles[0].volume
    };

    for (let i = 1; i < candles.length; i++) {
      const c = candles[i];
      const bucketStart = Math.floor(c.timestamp / bucketMs) * bucketMs;

      if (bucketStart === currentBucketStart) {
        working.high = Math.max(working.high, c.high);
        working.low = Math.min(working.low, c.low);
        working.close = c.close;
        working.volume += c.volume;
      } else {
        aggregated.push(working);
        currentBucketStart = bucketStart;
        working = {
          timestamp: bucketStart,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          volume: c.volume
        };
      }
    }

    aggregated.push(working);
    return aggregated;
  }

  /**
   * Update a higher-timeframe candle array incrementally with a new base candle.
   */
  public static pushCandleToTimeframe(
    targetCandles: Candle[],
    newCandle: Candle,
    targetTf: TimeFrame,
    maxBars: number = 250
  ): void {
    const bucketMs = TIMEFRAME_MS[targetTf];
    const bucketStart = Math.floor(newCandle.timestamp / bucketMs) * bucketMs;
    const last = targetCandles[targetCandles.length - 1];

    if (last && Math.floor(last.timestamp / bucketMs) * bucketMs === bucketStart) {
      last.high = Math.max(last.high, newCandle.high);
      last.low = Math.min(last.low, newCandle.low);
      last.close = newCandle.close;
      last.volume += newCandle.volume;
    } else {
      targetCandles.push({
        timestamp: bucketStart,
        open: newCandle.open,
        high: newCandle.high,
        low: newCandle.low,
        close: newCandle.close,
        volume: newCandle.volume
      });
      if (targetCandles.length > maxBars) {
        targetCandles.shift();
      }
    }
  }

  /**
   * Build a full MTF map from a seeded set of timeframes or resample from 1m base candles.
   */
  public static buildSnapshot(baseCandles: Candle[], existing?: MtfCandleMap): MtfCandleMap {
    const timeframes: TimeFrame[] = ['1m', '5m', '15m', '1h', '4h', '1d'];
    const result: MtfCandleMap = {};

    for (const tf of timeframes) {
      if (existing?.[tf] && existing[tf]!.length > 0) {
        result[tf] = existing[tf];
      } else if (tf === '1m') {
        result['1m'] = baseCandles;
      } else {
        result[tf] = TimeframeAggregator.resample(baseCandles, tf);
      }
    }
    return result;
  }

  public static getIntervalMs(tf: TimeFrame): number {
    return TIMEFRAME_MS[tf];
  }

  /**
   * Generate or fetch a full Multi-Timeframe candle seed aligned up to `anchorTimestamp`.
   * Useful for both live warm-up and historical MTF backtesting.
   */
  public static async seedFromAdapter(
    fetcher: (tf: TimeFrame, limit: number) => Promise<Candle[]>,
    endTimeLimit?: number
  ): Promise<MtfCandleMap> {
    const tfs: Array<{ tf: TimeFrame; limit: number }> = [
      { tf: '1d', limit: 60 },
      { tf: '4h', limit: 60 },
      { tf: '1h', limit: 80 },
      { tf: '15m', limit: 100 },
      { tf: '5m', limit: 120 },
      { tf: '1m', limit: 120 }
    ];

    const map: MtfCandleMap = {};
    for (const item of tfs) {
      const candles = await fetcher(item.tf, item.limit);
      map[item.tf] = endTimeLimit
        ? candles.filter(c => c.timestamp < endTimeLimit)
        : candles;
    }
    return map;
  }
}
