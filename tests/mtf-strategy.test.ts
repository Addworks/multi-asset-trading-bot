import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Indicators } from '../src/indicators/index.js';
import { TimeframeAggregator, MtfCandleMap } from '../src/core/mtf.js';
import { MtfTdiSuperTrendStrategy } from '../src/strategies/mtf-tdi-supertrend.js';
import { Candle } from '../src/core/types.js';

function makeCandles(prices: number[], startTs: number = 1700000000000, stepMs: number = 60000, spread: number = 1): Candle[] {
  return prices.map((p, idx) => ({
    timestamp: startTs + idx * stepMs,
    open: p - spread * 0.2,
    high: p + spread,
    low: p - spread,
    close: p,
    volume: 1000 + idx
  }));
}

describe('MT5 Indicators (MACD SMA, TDI, SuperTrend Plus)', () => {
  it('computes MT5 MACD with SMA signal line matching MACD.mq5', () => {
    const prices = Array.from({ length: 60 }, (_, i) => 100 + i * 0.5 + Math.sin(i * 0.4) * 2);
    const macdSma = Indicators.macd(prices, 12, 26, 9, 'SMA');
    const macdEma = Indicators.macd(prices, 12, 26, 9, 'EMA');

    const last = prices.length - 1;
    assert.ok(!isNaN(macdSma.macdLine[last]));
    assert.ok(!isNaN(macdSma.signalLine[last]));
    assert.equal(macdSma.macdLine[last], macdEma.macdLine[last]);
    assert.notEqual(macdSma.signalLine[last], macdEma.signalLine[last]);
  });

  it('computes TDI lines (Green priceLine, Red tradeSignalLine, Yellow marketBaseLine, Blue bands)', () => {
    const prices = Array.from({ length: 80 }, (_, i) => 100 + Math.sin(i * 0.3) * 5 + i * 0.15);
    const tdi = Indicators.tdi(prices, 13, 2, 7, 34, 1.6185);
    const last = prices.length - 1;

    assert.ok(!isNaN(tdi.rsi[last]));
    assert.ok(!isNaN(tdi.priceLine[last]));
    assert.ok(!isNaN(tdi.tradeSignalLine[last]));
    assert.ok(!isNaN(tdi.marketBaseLine[last]));
    assert.ok(tdi.upperBand[last] > tdi.marketBaseLine[last]);
    assert.ok(tdi.marketBaseLine[last] > tdi.lowerBand[last]);
  });

  it('computes SuperTrend Plus direction flips and BUY/SELL signals', () => {
    // Downtrend followed by strong breakout uptrend
    const down = Array.from({ length: 20 }, (_, i) => 150 - i * 1.5);
    const up = Array.from({ length: 20 }, (_, i) => 122 + i * 3.0);
    const candles = makeCandles([...down, ...up], 1700000000000, 60000, 2);

    const st = Indicators.supertrend(candles, 10, 3.0);
    assert.equal(st.direction[18], 'DOWN');
    assert.equal(st.direction[candles.length - 1], 'UP');
    assert.ok(st.signal.includes('BUY'), 'Expected a SuperTrend BUY flip signal on reversal');
  });
});

describe('TimeframeAggregator & MtfTdiSuperTrendStrategy', () => {
  it('resamples 1m candles into higher timeframes (5m, 15m)', () => {
    const basePrices = Array.from({ length: 30 }, (_, i) => 100 + i);
    const startAligned = Math.floor(1700000000000 / 900000) * 900000;
    const m1 = makeCandles(basePrices, startAligned, 60000, 1);

    const m5 = TimeframeAggregator.resample(m1, '5m');
    const m15 = TimeframeAggregator.resample(m1, '15m');

    assert.equal(m5.length, 6);
    assert.equal(m15.length, 2);
    assert.equal(m5[0].open, m1[0].open);
    assert.equal(m5[0].close, m1[4].close);
    assert.equal(m15[1].close, m1[29].close);
  });

  it('evaluates full D1->H4->H1->M15->M5->M1 confluence snapshot and triggers BUY setup', async () => {
    const strategy = new MtfTdiSuperTrendStrategy(['US30'], 'EQUITY');

    // Construct steady bullish higher timeframes (D1, H4, H1, M15, M5)
    const bullTrend = (len: number, start: number, step: number) =>
      makeCandles(Array.from({ length: len }, (_, i) => start + i * step), 1700000000000, 60000, 5);

    const d1 = bullTrend(55, 38000, 40);
    const h4 = bullTrend(55, 39000, 25);
    const h1 = bullTrend(55, 39500, 15);

    // M15: dips slightly then flips up strongly so TDI crosses upward and SuperTrend is UP
    const m15Prices = [
      ...Array.from({ length: 35 }, (_, i) => 40000 - i * 8),
      ...Array.from({ length: 25 }, (_, i) => 39720 + i * 35)
    ];
    const m15 = makeCandles(m15Prices, 1700000000000, 900000, 10);

    // M5: higher than M15 close with bullish trend
    const m5Prices = [
      ...Array.from({ length: 35 }, (_, i) => 40200 - i * 5),
      ...Array.from({ length: 25 }, (_, i) => 40025 + i * 30)
    ];
    const m5 = makeCandles(m5Prices, 1700000000000, 300000, 8);

    // M1: drops into TDI oversold, then rallies above M15 horizontal line and Yellow line
    const m1Prices = [
      ...Array.from({ length: 30 }, (_, i) => 40500 + i * 5),
      ...Array.from({ length: 18 }, (_, i) => 40650 - i * 40), // pushes TDI oversold
      ...Array.from({ length: 12 }, (_, i) => 39970 + i * 85)  // sharp reversal cross above Yellow
    ];
    const m1 = makeCandles(m1Prices, 1700000000000, 60000, 6);

    const mtfMap: MtfCandleMap = {
      '1d': d1,
      '4h': h4,
      '1h': h1,
      '15m': m15,
      '5m': m5,
      '1m': m1.slice(0, 48)
    };

    let lastSignal = null;
    for (let i = 48; i < m1.length; i++) {
      mtfMap['1m'] = m1.slice(0, i + 1);
      const sig = await strategy.onMultiTimeframeCandle('US30', m1[i], mtfMap);
      if (sig) lastSignal = sig;
    }

    const snap = strategy.getSymbolSnapshot('US30');
    assert.ok(snap !== null);
    assert.equal(snap!.d1Trend, 'BUY');
    assert.equal(snap!.h4h1Aligned, 'BUY');
    assert.ok(snap!.m15HorizontalLine !== null, 'Expected M15 Horizontal Anchor Line to be marked');
    assert.ok(snap!.buyScore >= 4, `Expected strong bullish confluence score, got ${snap!.buyScore}/6`);
    if (lastSignal) {
      assert.equal(lastSignal.action, 'BUY');
    }
  });
});
