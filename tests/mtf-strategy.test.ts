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

    const st = Indicators.supertrend(candles, 3, 1.0);
    assert.equal(st.direction[18], 'DOWN');
    assert.equal(st.direction[candles.length - 1], 'UP');
    assert.ok(st.signal.includes('BUY'), 'Expected a SuperTrend BUY flip signal on reversal');
    assert.equal(st.upperBand.length, candles.length);
    assert.equal(st.lowerBand.length, candles.length);
  });

  it('supports EMA dynamic baseline anchor for tighter indicator alignment', () => {
    const prices = Array.from({ length: 30 }, (_, i) => 100 + i * 0.5);
    const candles = makeCandles(prices, 1700000000000, 60000, 2);

    const stHl2 = Indicators.supertrend(candles, 3, 0.75, 'HL2');
    const stEma = Indicators.supertrend(candles, 3, 0.75, 'EMA', 5);

    const last = candles.length - 1;
    assert.ok(!isNaN(stEma.value[last]));
    assert.ok(stEma.lowerBand[last] !== stHl2.lowerBand[last]);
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

  it('evaluates full Gold D1->H4->H1->M15->M5->M1 confluence snapshot and marks M15 H-Line', async () => {
    const strategy = new MtfTdiSuperTrendStrategy(['XAU/USD'], 'FOREX');
    assert.equal(strategy.resolveProfile('XAU/USD'), 'GOLD');

    // Construct steady bullish higher timeframes (D1, H4, H1, M15, M5)
    const bullTrend = (len: number, start: number, step: number) =>
      makeCandles(Array.from({ length: len }, (_, i) => start + i * step), 1700000000000, 60000, 5);

    const d1 = bullTrend(55, 2400, 3);
    const h4 = bullTrend(55, 2500, 2);
    const h1 = bullTrend(55, 2550, 1.5);

    // M15: dips slightly then flips up strongly so TDI crosses upward and SuperTrend is UP
    const m15Prices = [
      ...Array.from({ length: 35 }, (_, i) => 2600 - i * 1.2),
      ...Array.from({ length: 25 }, (_, i) => 2558 + i * 3.5)
    ];
    const m15 = makeCandles(m15Prices, 1700000000000, 900000, 2);

    // M5: higher than M15 close with bullish trend
    const m5Prices = [
      ...Array.from({ length: 35 }, (_, i) => 2610 - i * 0.8),
      ...Array.from({ length: 25 }, (_, i) => 2582 + i * 3.0)
    ];
    const m5 = makeCandles(m5Prices, 1700000000000, 300000, 1.5);

    // M1: drops into TDI oversold, then rallies above M15 horizontal line and Yellow line
    const m1Prices = [
      ...Array.from({ length: 30 }, (_, i) => 2620 + i * 0.5),
      ...Array.from({ length: 18 }, (_, i) => 2635 - i * 4.0), // pushes TDI oversold
      ...Array.from({ length: 12 }, (_, i) => 2567 + i * 8.5)  // sharp reversal cross above Yellow
    ];
    const m1 = makeCandles(m1Prices, 1700000000000, 60000, 1);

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
      const sig = await strategy.onMultiTimeframeCandle('XAU/USD', m1[i], mtfMap);
      if (sig) lastSignal = sig;
    }

    const snap = strategy.getSymbolSnapshot('XAU/USD');
    assert.ok(snap !== null);
    assert.equal(snap!.profile, 'GOLD');
    assert.equal(snap!.d1Trend, 'BUY');
    assert.equal(snap!.h4h1Aligned, 'BUY');
    assert.ok(snap!.m15HorizontalLine !== null, 'Expected M15 Horizontal Anchor Line to be marked');
    assert.ok(snap!.buyScore >= 4, `Expected strong bullish confluence score, got ${snap!.buyScore}/6`);
    if (lastSignal) {
      assert.equal(lastSignal.action, 'BUY');
    }
  });

  it('evaluates Forex & Stocks BUY rule (D1 Hist<0 + ST BUY, H4/H1/M15/M5 aligned, M1 TDI overbought -> cross Yellow)', async () => {
    const strategy = new MtfTdiSuperTrendStrategy(['EUR/USD'], 'FOREX');
    assert.equal(strategy.resolveProfile('EUR/USD'), 'FOREX_STOCKS');

    // D1: prolonged downtrend followed by strong bounce so MACD > Signal while MACD is still < 0, and SuperTrend flips UP
    const d1Prices = [
      ...Array.from({ length: 42 }, (_, i) => 1.1500 - i * 0.0020),
      ...Array.from({ length: 12 }, (_, i) => 1.0680 + i * 0.0032)
    ];
    const d1 = makeCandles(d1Prices, 1700000000000, 86400000, 0.0010);

    const bullFx = (len: number, start: number, step: number, stepMs: number) =>
      makeCandles(Array.from({ length: len }, (_, i) => start + i * step + (i * i * step * 0.03)), 1700000000000, stepMs, 0.0005);

    const h4 = bullFx(55, 1.0700, 0.0006, 14400000);
    const h1 = bullFx(55, 1.0800, 0.0005, 3600000);
    const m15 = makeCandles([
      ...Array.from({ length: 40 }, (_, i) => 1.0950 - i * 0.0003),
      ...Array.from({ length: 18 }, (_, i) => 1.0830 + i * 0.0012 + i * i * 0.00005)
    ], 1700000000000, 900000, 0.0003);
    const m5 = bullFx(55, 1.0900, 0.0003, 300000);

    // M1: neutral oscillating base (~50 RSI), spikes to TDI overbought (>=68), dips below Yellow, then rallies sharply with MACD twist + Green > Yellow
    const m1Base = Array.from({ length: 36 }, (_, i) => 1.1000 + (i % 2 === 0 ? 0.0005 : -0.0005));
    const m1Spike = Array.from({ length: 8 }, (_, i) => 1.1005 + i * 0.0010);  // pushes TDI overbought (>=68)
    const m1Dip = Array.from({ length: 10 }, (_, i) => 1.1075 - i * 0.0012);    // pulls TDI below Yellow & MACD < signal
    const m1Rally = Array.from({ length: 10 }, (_, i) => 1.0967 + i * 0.0020);  // M1 MACD twist BUY + Green > Yellow
    const m1 = makeCandles([...m1Base, ...m1Spike, ...m1Dip, ...m1Rally], 1700000000000, 60000, 0.0002);

    const mtfMap: MtfCandleMap = {
      '1d': d1,
      '4h': h4,
      '1h': h1,
      '15m': m15,
      '5m': m5,
      '1m': m1.slice(0, 44)
    };

    let buySignal = null;
    for (let i = 44; i < m1.length; i++) {
      mtfMap['1m'] = m1.slice(0, i + 1);
      const sig = await strategy.onMultiTimeframeCandle('EUR/USD', m1[i], mtfMap);
      if (sig && sig.action === 'BUY') buySignal = sig;
    }

    const snap = strategy.getSymbolSnapshot('EUR/USD');
    assert.ok(snap !== null);
    assert.equal(snap!.profile, 'FOREX_STOCKS');
    assert.ok(snap!.stages['1d'].macdValue < 0, `Expected D1 MACD < 0, got ${snap!.stages['1d'].macdValue}`);
    assert.equal(snap!.d1Trend, 'BUY');
    assert.equal(snap!.h4h1Aligned, 'BUY');
    assert.ok(buySignal !== null, `Expected FOREX_STOCKS BUY signal, got score=${snap!.buyScore}/6`);
  });

  it('evaluates Forex & Stocks SELL rule (D1 Hist>0, H4/H1/M15/M5 ST+MACD SELL, M1 TDI oversold -> cross Yellow)', async () => {
    const strategy = new MtfTdiSuperTrendStrategy(['AAPL'], 'EQUITY');
    assert.equal(strategy.resolveProfile('AAPL'), 'FOREX_STOCKS');

    // D1: prolonged uptrend then rollover so MACD < Signal while MACD > 0
    const d1Prices = [
      ...Array.from({ length: 42 }, (_, i) => 150 + i * 1.2),
      ...Array.from({ length: 12 }, (_, i) => 199 - i * 1.6)
    ];
    const d1 = makeCandles(d1Prices, 1700000000000, 86400000, 0.8);

    const bearStk = (len: number, start: number, step: number, stepMs: number) =>
      makeCandles(Array.from({ length: len }, (_, i) => start - i * step - (i * i * step * 0.03)), 1700000000000, stepMs, 0.4);

    const h4 = bearStk(55, 195, 0.4, 14400000);
    const h1 = bearStk(55, 190, 0.3, 3600000);
    const m15 = bearStk(55, 185, 0.25, 900000);
    const m5 = bearStk(55, 182, 0.2, 300000);

    // M1: neutral base (~50 RSI), drops to TDI oversold (<=32), bounces mildly, then drops below Yellow with ST+MACD SELL
    const m1BaseSell = Array.from({ length: 36 }, (_, i) => 178 + (i % 2 === 0 ? 0.5 : -0.5));
    const m1Drop1 = Array.from({ length: 8 }, (_, i) => 177.5 - i * 1.1);       // pushes TDI oversold (<=32)
    const m1Bounce = Array.from({ length: 6 }, (_, i) => 169.8 + i * 0.9);      // brief bounce
    const m1Drop2 = Array.from({ length: 10 }, (_, i) => 174.0 - i * 1.4);      // drops below Yellow + ST/MACD SELL
    const m1 = makeCandles([...m1BaseSell, ...m1Drop1, ...m1Bounce, ...m1Drop2], 1700000000000, 60000, 0.2);

    const mtfMap: MtfCandleMap = {
      '1d': d1,
      '4h': h4,
      '1h': h1,
      '15m': m15,
      '5m': m5,
      '1m': m1.slice(0, 44)
    };

    let sellSignal = null;
    for (let i = 44; i < m1.length; i++) {
      mtfMap['1m'] = m1.slice(0, i + 1);
      const sig = await strategy.onMultiTimeframeCandle('AAPL', m1[i], mtfMap);
      if (sig && sig.action === 'SELL') sellSignal = sig;
    }

    const snap = strategy.getSymbolSnapshot('AAPL');
    assert.ok(snap !== null);
    assert.equal(snap!.profile, 'FOREX_STOCKS');
    assert.ok(snap!.stages['1d'].macdValue > 0, `Expected D1 MACD > 0, got ${snap!.stages['1d'].macdValue}`);
    assert.equal(snap!.d1Trend, 'SELL');
    assert.equal(snap!.h4h1Aligned, 'SELL');
    assert.ok(sellSignal !== null, `Expected FOREX_STOCKS SELL signal, got score=${snap!.sellScore}/6`);
  });

  it('parses and compiles SuperTrend Reversal Playbook (Playbook #1)', () => {
    const rawText = `D1. - BUY
Super trend signal buy TREND

M15 Super trend signal buy to follow TREND

M1 Super trend signal buy place buy order
close buy order when super trend signal sell
then counter trend place sell order
close counter trend sell order when super trend signal buy
place buy order after counter trend when super trend signal buy`;

    const strategy = new MtfTdiSuperTrendStrategy(['XAU/USD'], 'FOREX');
    const ruleset = strategy.setCustomPlaybook(rawText, 'Playbook #1 SuperTrend Reversal');

    assert.equal(ruleset.name, 'Playbook #1 SuperTrend Reversal');
    assert.equal(ruleset.buy['1d'].supertrend, 'BUY');
    assert.equal(ruleset.buy['15m'].supertrend, 'BUY');
    assert.equal(ruleset.buy['1m'].supertrend, 'BUY');
  });
});
