import { BaseStrategy } from './base.js';
import { AssetClass, Candle, Signal } from '../core/types.js';
import { Indicators } from '../indicators/index.js';

export interface TrendEmaParams {
  fastEmaPeriod: number;
  slowEmaPeriod: number;
  atrPeriod: number;
  atrMultiplier: number;
}

export class TrendEmaStrategy extends BaseStrategy {
  constructor(
    symbols: string[],
    assetClass: AssetClass = 'EQUITY',
    customParams: Partial<TrendEmaParams> = {}
  ) {
    const defaultParams: TrendEmaParams = {
      fastEmaPeriod: 12,
      slowEmaPeriod: 26,
      atrPeriod: 14,
      atrMultiplier: 2.0,
      ...customParams
    };

    super({
      name: 'EMA_Trend_Cross',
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
    const params = this.params as TrendEmaParams;
    const minBars = Math.max(params.slowEmaPeriod, params.atrPeriod) + 5;

    if (candleHistory.length < minBars) {
      return null;
    }

    const closePrices = candleHistory.map(c => c.close);
    const fastEma = Indicators.ema(closePrices, params.fastEmaPeriod);
    const slowEma = Indicators.ema(closePrices, params.slowEmaPeriod);
    const atr = Indicators.atr(candleHistory, params.atrPeriod);

    const len = candleHistory.length - 1;
    const currentClose = candle.close;

    const currFast = fastEma[len];
    const prevFast = fastEma[len - 1];
    const currSlow = slowEma[len];
    const prevSlow = slowEma[len - 1];
    const currAtr = atr[len];

    if (isNaN(currFast) || isNaN(currSlow) || isNaN(currAtr)) {
      return null;
    }

    // Golden Cross: Fast EMA crosses above Slow EMA
    const goldenCross = prevFast <= prevSlow && currFast > currSlow;
    if (goldenCross) {
      const stopLoss = currentClose - (currAtr * params.atrMultiplier);
      const takeProfit = currentClose + (currAtr * params.atrMultiplier * 2.5);

      return {
        symbol,
        assetClass: this.assetClass,
        action: 'BUY',
        confidence: 0.85,
        reason: `EMA Golden Cross (EMA${params.fastEmaPeriod} > EMA${params.slowEmaPeriod})`,
        targetPrice: currentClose,
        stopLoss,
        takeProfit,
        indicators: {
          fastEma: Number(currFast.toFixed(2)),
          slowEma: Number(currSlow.toFixed(2)),
          atr: Number(currAtr.toFixed(4))
        }
      };
    }

    // Death Cross: Fast EMA crosses below Slow EMA
    const deathCross = prevFast >= prevSlow && currFast < currSlow;
    if (deathCross) {
      return {
        symbol,
        assetClass: this.assetClass,
        action: 'SELL',
        confidence: 0.85,
        reason: `EMA Death Cross (EMA${params.fastEmaPeriod} < EMA${params.slowEmaPeriod})`,
        targetPrice: currentClose,
        indicators: {
          fastEma: Number(currFast.toFixed(2)),
          slowEma: Number(currSlow.toFixed(2))
        }
      };
    }

    return null;
  }
}
