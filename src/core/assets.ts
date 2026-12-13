import { AssetClass } from './types.js';

export interface DynamicAssetConfig {
  symbol: string;
  assetClass: AssetClass;
  basePrice: number;
  enabled: boolean;
  addedAt: number;
}

export class AssetRegistry {
  private static assets: Map<string, DynamicAssetConfig> = new Map([
    // Default Commodity Assets
    ['XAU/USD', { symbol: 'XAU/USD', assetClass: 'COMMODITY', basePrice: 2650.0, enabled: true, addedAt: Date.now() }],
    ['XAG/USD', { symbol: 'XAG/USD', assetClass: 'COMMODITY', basePrice: 31.5, enabled: true, addedAt: Date.now() }],
    ['OIL/USD', { symbol: 'OIL/USD', assetClass: 'COMMODITY', basePrice: 71.2, enabled: true, addedAt: Date.now() }],

    // Default Crypto Assets
    ['BTC/USDT', { symbol: 'BTC/USDT', assetClass: 'CRYPTO', basePrice: 65000.0, enabled: true, addedAt: Date.now() }],
    ['ETH/USDT', { symbol: 'ETH/USDT', assetClass: 'CRYPTO', basePrice: 3400.0, enabled: true, addedAt: Date.now() }],
    ['SOL/USDT', { symbol: 'SOL/USDT', assetClass: 'CRYPTO', basePrice: 185.0, enabled: true, addedAt: Date.now() }],

    // Default Equities Assets
    ['AAPL', { symbol: 'AAPL', assetClass: 'EQUITY', basePrice: 185.0, enabled: true, addedAt: Date.now() }],
    ['TSLA', { symbol: 'TSLA', assetClass: 'EQUITY', basePrice: 220.0, enabled: true, addedAt: Date.now() }],
    ['NVDA', { symbol: 'NVDA', assetClass: 'EQUITY', basePrice: 135.0, enabled: true, addedAt: Date.now() }],

    // Default Forex Pairs
    ['EUR/USD', { symbol: 'EUR/USD', assetClass: 'FOREX', basePrice: 1.085, enabled: true, addedAt: Date.now() }],
    ['GBP/USD', { symbol: 'GBP/USD', assetClass: 'FOREX', basePrice: 1.265, enabled: true, addedAt: Date.now() }],
    ['USD/JPY', { symbol: 'USD/JPY', assetClass: 'FOREX', basePrice: 152.5, enabled: true, addedAt: Date.now() }],
    ['USD/CHF', { symbol: 'USD/CHF', assetClass: 'FOREX', basePrice: 0.882, enabled: true, addedAt: Date.now() }],
    ['USD/CAD', { symbol: 'USD/CAD', assetClass: 'FOREX', basePrice: 1.395, enabled: true, addedAt: Date.now() }],
    ['AUD/USD', { symbol: 'AUD/USD', assetClass: 'FOREX', basePrice: 0.652, enabled: true, addedAt: Date.now() }],
    ['NZD/USD', { symbol: 'NZD/USD', assetClass: 'FOREX', basePrice: 0.591, enabled: true, addedAt: Date.now() }],
    ['USD/MXN', { symbol: 'USD/MXN', assetClass: 'FOREX', basePrice: 20.35, enabled: true, addedAt: Date.now() }],
    ['USD/SEK', { symbol: 'USD/SEK', assetClass: 'FOREX', basePrice: 10.92, enabled: true, addedAt: Date.now() }],
    ['USD/NOK', { symbol: 'USD/NOK', assetClass: 'FOREX', basePrice: 11.15, enabled: true, addedAt: Date.now() }],
    ['USD/SGD', { symbol: 'USD/SGD', assetClass: 'FOREX', basePrice: 1.348, enabled: true, addedAt: Date.now() }],
    ['USD/HKD', { symbol: 'USD/HKD', assetClass: 'FOREX', basePrice: 7.782, enabled: true, addedAt: Date.now() }],
    ['USD/ZAR', { symbol: 'USD/ZAR', assetClass: 'FOREX', basePrice: 18.15, enabled: true, addedAt: Date.now() }],
    ['USD/TRY', { symbol: 'USD/TRY', assetClass: 'FOREX', basePrice: 34.85, enabled: true, addedAt: Date.now() }],
    ['USD/PLN', { symbol: 'USD/PLN', assetClass: 'FOREX', basePrice: 4.085, enabled: true, addedAt: Date.now() }]
  ]);

  public static getAssets(): DynamicAssetConfig[] {
    return Array.from(this.assets.values());
  }

  public static getEnabledAssets(): DynamicAssetConfig[] {
    return Array.from(this.assets.values()).filter(a => a.enabled);
  }

  public static addAsset(symbol: string, assetClass: AssetClass, basePrice: number): DynamicAssetConfig {
    const symUpper = symbol.toUpperCase().trim();
    const config: DynamicAssetConfig = {
      symbol: symUpper,
      assetClass,
      basePrice: basePrice > 0 ? basePrice : 100.0,
      enabled: true,
      addedAt: Date.now()
    };
    this.assets.set(symUpper, config);
    return config;
  }

  public static removeAsset(symbol: string): boolean {
    return this.assets.delete(symbol.toUpperCase().trim());
  }

  public static toggleAsset(symbol: string, enabled: boolean): DynamicAssetConfig | undefined {
    const config = this.assets.get(symbol.toUpperCase().trim());
    if (config) {
      config.enabled = enabled;
    }
    return config;
  }
}
