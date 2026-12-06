import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Indicators } from '../src/indicators/index.js';
import { Candle } from '../src/core/types.js';

describe('Indicators Technical Analysis Suite', () => {
  it('calculates SMA accurately', () => {
    const data = [10, 20, 30, 40, 50];
    const sma3 = Indicators.sma(data, 3);
    assert.ok(isNaN(sma3[0]));
    assert.ok(isNaN(sma3[1]));
    assert.equal(sma3[2], 20); // (10+20+30)/3
    assert.equal(sma3[3], 30); // (20+30+40)/3
    assert.equal(sma3[4], 40); // (30+40+50)/3
  });

  it('calculates EMA with proper smoothing weight', () => {
    const data = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
    const ema = Indicators.ema(data, 5);
    assert.ok(isNaN(ema[0]));
    assert.ok(!isNaN(ema[4]));
    assert.ok(ema[9] > ema[5]);
  });

  it('calculates RSI values bounded between 0 and 100', () => {
    // Upward trend
    const upData = [100, 102, 105, 108, 112, 115, 120, 125, 130, 135, 140, 145, 150, 155, 160, 165];
    const rsi = Indicators.rsi(upData, 14);
    const lastRsi = rsi[rsi.length - 1];
    assert.ok(!isNaN(lastRsi));
    assert.ok(lastRsi > 70, `Expected RSI > 70 for uptrend, got ${lastRsi}`);
    assert.ok(lastRsi <= 100);
  });

  it('calculates Bollinger Bands with upper > middle > lower', () => {
    const data = [100, 102, 101, 103, 102, 104, 103, 105, 104, 106, 105, 107, 106, 108, 107, 109, 108, 110, 109, 111, 110];
    const bbands = Indicators.bollingerBands(data, 10, 2);
    const lastIdx = data.length - 1;
    
    assert.ok(bbands.upper[lastIdx] > bbands.middle[lastIdx]);
    assert.ok(bbands.middle[lastIdx] > bbands.lower[lastIdx]);
  });

  it('calculates ATR correctly', () => {
    const candles: Candle[] = [];
    for (let i = 0; i < 20; i++) {
      candles.push({
        timestamp: i * 1000,
        open: 100 + i,
        high: 105 + i,
        low: 95 + i,
        close: 102 + i,
        volume: 1000
      });
    }
    const atr = Indicators.atr(candles, 14);
    const lastAtr = atr[atr.length - 1];
    assert.ok(!isNaN(lastAtr));
    assert.ok(lastAtr >= 10);
  });
});
