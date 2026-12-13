import { BaseStrategy } from './base.js';
import { MomentumRsiStrategy } from './momentum-rsi.js';
import { TrendEmaStrategy } from './trend-ema.js';
import { MeanReversionStrategy } from './mean-reversion.js';
import { MtfTdiSuperTrendStrategy } from './mtf-tdi-supertrend.js';
import { AssetClass } from '../core/types.js';

export class StrategyRegistry {
  private static strategies: Map<string, (symbols: string[], assetClass: AssetClass, params?: any) => BaseStrategy> = new Map();

  static {
    StrategyRegistry.register('momentum-rsi', (symbols, assetClass, params) => new MomentumRsiStrategy(symbols, assetClass, params));
    StrategyRegistry.register('trend-ema', (symbols, assetClass, params) => new TrendEmaStrategy(symbols, assetClass, params));
    StrategyRegistry.register('mean-reversion', (symbols, assetClass, params) => new MeanReversionStrategy(symbols, assetClass, params));
    StrategyRegistry.register('mtf-scalping', (symbols, assetClass, params) => new MtfTdiSuperTrendStrategy(symbols, assetClass, params));
    StrategyRegistry.register('mtf-gold', (symbols, assetClass, params) => new MtfTdiSuperTrendStrategy(symbols, assetClass, { ...params, profile: 'GOLD' }));
    StrategyRegistry.register('mtf-forex-stocks', (symbols, assetClass, params) => new MtfTdiSuperTrendStrategy(symbols, assetClass, { ...params, profile: 'FOREX_STOCKS' }));
    StrategyRegistry.register('mtf-custom', (symbols, assetClass, params) => new MtfTdiSuperTrendStrategy(symbols, assetClass, { ...params, profile: 'CUSTOM' }));
  }

  public static register(
    id: string,
    factory: (symbols: string[], assetClass: AssetClass, params?: any) => BaseStrategy
  ): void {
    this.strategies.set(id.toLowerCase(), factory);
  }

  public static create(id: string, symbols: string[], assetClass: AssetClass, params?: any): BaseStrategy {
    const factory = this.strategies.get(id.toLowerCase());
    if (!factory) {
      throw new Error(`Strategy "${id}" not found. Available: ${Array.from(this.strategies.keys()).join(', ')}`);
    }
    return factory(symbols, assetClass, params);
  }

  public static getAvailableStrategies(): string[] {
    return Array.from(this.strategies.keys());
  }
}
