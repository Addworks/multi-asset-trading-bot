import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Mt5ExchangeAdapter } from '../src/adapters/mt5/index.js';

describe('Mt5ExchangeAdapter Suite', () => {
  it('initializes gracefully in mock mode when bridge is not active', async () => {
    const adapter = new Mt5ExchangeAdapter({ bridgeUrl: 'http://127.0.0.1:59999' });
    await adapter.initialize();

    assert.equal(adapter.exchangeId, 'mt5');
    assert.equal(adapter.assetClass, 'FOREX');
    assert.equal(adapter.isPaper, true);
  });

  it('fetches mock tickers and candles when offline', async () => {
    const adapter = new Mt5ExchangeAdapter({ bridgeUrl: 'http://127.0.0.1:59999' });
    await adapter.initialize();

    const ticker = await adapter.fetchTicker('EUR/USD');
    assert.equal(ticker.symbol, 'EUR/USD');
    assert.equal(ticker.exchange, 'mt5');
    assert.ok(ticker.ask > 0);

    const candles = await adapter.fetchCandles('EUR/USD', '15m', 50);
    assert.equal(candles.length, 51);
    assert.ok(candles[0].close > 0);
  });

  it('executes orders and manages balances in offline/mock state', async () => {
    const adapter = new Mt5ExchangeAdapter({ bridgeUrl: 'http://127.0.0.1:59999' });
    await adapter.initialize();

    const order = await adapter.createOrder({
      symbol: 'XAU/USD',
      side: 'BUY',
      type: 'MARKET',
      amount: 1.0
    });

    assert.equal(order.status, 'FILLED');
    assert.equal(order.symbol, 'XAU/USD');
    assert.equal(order.exchange, 'mt5');

    const balances = await adapter.fetchBalances();
    assert.ok(balances.length > 0);
    assert.equal(balances[0].total, 100000);
  });
});
