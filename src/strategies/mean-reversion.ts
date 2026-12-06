import { BaseStrategy } from './base.js';
import { AssetClass, Candle, Signal } from '../core/types.js';
import { Indicators } from '../indicators/index.js';

export interface MeanReversionParams {
  bbPeriod: number;
  bbStdDev: number;
  rsiPeriod: number;
}

export class MeanReversionStrategy extends BaseStrategy {
  constructor(
    symbols: string[],
    assetClass: AssetClass = 'FOREX',
    customParams: Partial<MeanReversionParams> = {}
  ) {
    const defaultParams: MeanReversionParams = {
      bbPeriod: 20,
      bbStdDev: 2.0,
      rsiPeriod: 14,
      ...customParams
    };

    super({
      name: 'Mean_Reversion_Bollinger',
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
    const params = this.params as MeanReversionParams;
    const minBars = Math.max(params.bbPeriod, params.rsiPeriod) + 5;

    if (candleHistory.length < minBars) {
      return null;
    }

    const closePrices = candleHistory.map(c => c.close);
    const bbands = Indicators.bollingerBands(closePrices, params.bbPeriod, params.bbStdDev);
    const rsi = Indicators.rsi(closePrices, params.rsiPeriod);

    const len = candleHistory.length - 1;
    const currentClose = candle.close;
    const lowerBand = bbands.lower[len];
    const middleBand = bbands.middle[len];
    const upperBand = bbands.upper[len];
    const currentRsi = rsi[len];

    if (isNaN(lowerBand) || isNaN(upperBand) || isNaN(currentRsi)) {
      return null;
    }

    // Long entry: Price pierced or touched lower band and RSI is low (< 35)
    if (currentClose <= lowerBand && currentRsi <= 35) {
      const stopDistance = Math.abs(currentClose - lowerBand) * 1.5 || currentClose * 0.01;
      return {
        symbol,
        assetClass: this.assetClass,
        action: 'BUY',
        confidence: 0.8,
        reason: `Price pierced lower Bollinger Band (${lowerBand.toFixed(4)}) with RSI ${currentRsi.toFixed(1)}`,
        targetPrice: currentClose,
        stopLoss: currentClose - stopDistance,
        takeProfit: middleBand, // Target reversion to the mean (middle band)
        indicators: {
          lowerBand: Number(lowerBand.toFixed(4)),
          middleBand: Number(middleBand.toFixed(4)),
          upperBand: Number(upperBand.toFixed(4)),
          rsi: Number(currentRsi.toFixed(2))
        }
      };
    }

    // Short/Exit entry: Price pierced upper band and RSI is high (> 65)
    if (currentClose >= upperBand && currentRsi >= 65) {
      return {
        symbol,
        assetClass: this.assetClass,
        action: 'SELL',
        confidence: 0.8,
        reason: `Price reached upper Bollinger Band (${upperBand.toFixed(4)}) with RSI ${currentRsi.toFixed(1)}`,
        targetPrice: currentClose,
        stopLoss: currentClose + (Math.abs(upperBand - currentClose) * 1.5 || currentClose * 0.01),
        takeProfit: middleBand,
        indicators: {
          lowerBand: Number(lowerBand.toFixed(4)),
          middleBand: Number(middleBand.toFixed(4)),
          upperBand: Number(upperBand.toFixed(4)),
          rsi: Number(currentRsi.toFixed(2))
        }
      };
    }

    return null;
  }
}
