import { AssetClass, Candle, Signal, Ticker } from '../core/types.js';
import { MtfCandleMap } from '../core/mtf.js';

export interface StrategyConfig {
  name: string;
  symbols: string[];
  assetClass: AssetClass;
  params: Record<string, any>;
}

export abstract class BaseStrategy {
  public readonly name: string;
  public readonly symbols: string[];
  public readonly assetClass: AssetClass;
  protected params: Record<string, any>;

  constructor(config: StrategyConfig) {
    this.name = config.name;
    this.symbols = config.symbols;
    this.assetClass = config.assetClass;
    this.params = { ...config.params };
  }

  public getParams(): Record<string, any> {
    return { ...this.params };
  }

  public setParams(newParams: Record<string, any>): void {
    this.params = { ...this.params, ...newParams };
  }

  /**
   * Called on each incoming candle/bar to generate trading signals.
   */
  public abstract onCandle(
    symbol: string,
    candle: Candle,
    candleHistory: Candle[]
  ): Promise<Signal | null>;

  /**
   * Optional multi-timeframe hook receiving synchronized higher & lower timeframe candles.
   * Defaults to evaluating `onCandle` on the base timeframe (`1m` or `1h` whichever is populated).
   */
  public async onMultiTimeframeCandle(
    symbol: string,
    candle: Candle,
    mtfCandles: MtfCandleMap
  ): Promise<Signal | null> {
    const history = mtfCandles['1m'] ?? mtfCandles['1h'] ?? mtfCandles['5m'] ?? [candle];
    return this.onCandle(symbol, candle, history);
  }

  /**
   * Optional hook for real-time tick-by-tick evaluations.
   */
  public async onTicker(ticker: Ticker): Promise<Signal | null> {
    return null;
  }
}
