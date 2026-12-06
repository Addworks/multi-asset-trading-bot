import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BacktestEngine } from '../src/backtest/engine.js';
import { MomentumRsiStrategy } from '../src/strategies/momentum-rsi.js';
import { PaperExchangeAdapter } from '../src/adapters/paper/index.js';

describe('Backtesting Engine Suite', () => {
  it('runs backtest simulation across generated candles and outputs metrics', async () => {
    const strategy = new MomentumRsiStrategy(['BTC/USDT'], 'CRYPTO');
    const engine = new BacktestEngine(strategy, {
      symbol: 'BTC/USDT',
      assetClass: 'CRYPTO',
      initialBalance: 10000,
      timeframe: '1h'
    });

    const paperAdapter = new PaperExchangeAdapter('sim', 'CRYPTO');
    const candles = await paperAdapter.fetchCandles('BTC/USDT', '1h', 200);

    const result = await engine.run(candles);

    assert.equal(result.symbol, 'BTC/USDT');
    assert.equal(result.initialBalance, 10000);
    assert.ok(typeof result.finalBalance === 'number');
    assert.ok(typeof result.netProfit === 'number');
    assert.ok(typeof result.winRate === 'number');
    assert.ok(typeof result.profitFactor === 'number');
    assert.ok(result.equityCurve.length > 0);
  });
});
