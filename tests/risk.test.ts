import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RiskManager } from '../src/core/risk.js';
import { PortfolioTracker } from '../src/core/portfolio.js';
import { Signal } from '../src/core/types.js';

describe('Risk Management Guardrails Suite', () => {
  it('trips circuit breaker when max drawdown percent is breached', () => {
    const risk = new RiskManager({ maxDrawdownPercent: 10, dailyLossLimitUsd: 2000 }, 10000);
    assert.equal(risk.isCircuitBreakerActive().tripped, false);

    // Minor drop: 5% drawdown -> no breaker
    risk.updateEquity(9500);
    assert.equal(risk.isCircuitBreakerActive().tripped, false);

    // 12% drawdown from initial 10,000 peak -> breaker trips!
    risk.updateEquity(8800);
    assert.equal(risk.isCircuitBreakerActive().tripped, true);
    assert.ok(risk.isCircuitBreakerActive().reason.includes('Max drawdown limit exceeded'));
  });

  it('trips circuit breaker when daily loss limit is hit', () => {
    const risk = new RiskManager({ dailyLossLimitUsd: 500, maxDrawdownPercent: 20 }, 10000);
    risk.updateEquity(9500); // $500 loss
    assert.equal(risk.isCircuitBreakerActive().tripped, true);
    assert.ok(risk.isCircuitBreakerActive().reason.includes('Daily loss limit breached'));
  });

  it('rejects signals when circuit breaker is active', () => {
    const risk = new RiskManager({ maxDrawdownPercent: 10 }, 10000);
    risk.tripCircuitBreaker('Emergency test stop');

    const signal: Signal = {
      symbol: 'BTC/USDT',
      assetClass: 'CRYPTO',
      action: 'BUY',
      confidence: 0.9,
      reason: 'Strong signal'
    };

    const check = risk.validateSignal(signal, [], 60000);
    assert.equal(check.allowed, false);
    assert.ok(check.reason?.includes('Circuit breaker active'));
  });

  it('does not restrict position count by default unless maxOpenPositions is specified', () => {
    const risk = new RiskManager({}, 10000);
    const signal: Signal = {
      symbol: 'SOL/USDT',
      assetClass: 'CRYPTO',
      action: 'BUY',
      confidence: 0.8,
      reason: 'Breakout'
    };

    const mockPositions: any[] = Array(10).fill({ symbol: 'OTHER' });
    const check = risk.validateSignal(signal, mockPositions, 150);
    assert.equal(check.allowed, true);
  });

  it('enforces maximum open positions limit when explicitly configured', () => {
    const risk = new RiskManager({ maxOpenPositions: 2 }, 10000);
    const signal: Signal = {
      symbol: 'SOL/USDT',
      assetClass: 'CRYPTO',
      action: 'BUY',
      confidence: 0.8,
      reason: 'Breakout'
    };

    const mockPositions: any[] = [
      { symbol: 'BTC/USDT' },
      { symbol: 'ETH/USDT' }
    ];

    const check = risk.validateSignal(signal, mockPositions, 150);
    assert.equal(check.allowed, false);
    assert.ok(check.reason?.includes('Max open positions limit reached'));
  });

  it('rejects trades that violate forex currency correlation guardrails', () => {
    const risk = new RiskManager({ maxCurrencyCorrelationCount: 1 }, 10000);
    const mockPos = [{
      symbol: 'EUR/USD',
      assetClass: 'FOREX' as const,
      exchange: 'paper',
      side: 'LONG' as const,
      entryPrice: 1.085,
      currentPrice: 1.085,
      amount: 10000,
      unrealizedPnl: 0,
      unrealizedPnlPercent: 0,
      realizedPnl: 0,
      updatedAt: Date.now()
    }];

    const sig: Signal = { symbol: 'GBP/USD', assetClass: 'FOREX', action: 'BUY', confidence: 0.85, reason: 'Test correlation' };
    const res = risk.validateSignal(sig, mockPos, 1.265);
    assert.equal(res.allowed, false);
    assert.match(res.reason ?? '', /Currency correlation limit reached/);
  });

  it('sizes positions based on fractional risk', () => {
    const risk = new RiskManager({
      riskPerTradePercent: 2.0,
      maxPositionSizeUsd: 5000,
      defaultStopLossPercent: 2.0
    }, 10000);

    const signal: Signal = {
      symbol: 'AAPL',
      assetClass: 'EQUITY',
      action: 'BUY',
      confidence: 0.85,
      reason: 'EMA trend'
    };

    const check = risk.validateSignal(signal, [], 100);
    assert.equal(check.allowed, true);
    assert.ok(check.adjustedAmount! > 0);
    assert.ok(check.stopLoss! < 100);
    assert.ok(check.takeProfit! > 100);
  });
});

describe('Portfolio Tracker Suite', () => {
  it('correctly tracks position lifecycle and realized PnL', () => {
    const portfolio = new PortfolioTracker(10000, 'USD');
    assert.equal(portfolio.getTotalEquity(), 10000);

    // Open LONG position: 10 shares @ $100 = $1,000 cost
    const pos = portfolio.openPosition('AAPL', 'EQUITY', 'paper', 'LONG', 10, 100, 95, 110);
    assert.equal(pos.symbol, 'AAPL');
    assert.equal(pos.amount, 10);
    assert.equal(portfolio.getBalance('USD').used, 1000);
    assert.equal(portfolio.getBalance('USD').free, 9000);

    // Price moves to $110 -> Unrealized PnL = +$100
    portfolio.updateMarketPrice('AAPL', 110);
    assert.equal(portfolio.getPosition('AAPL')?.unrealizedPnl, 100);
    assert.equal(portfolio.getTotalEquity(), 10100);

    // Close position at $110 with $2 fee
    const closeResult = portfolio.closePosition('AAPL', 110, 2, 'Take profit reached');
    assert.ok(closeResult);
    assert.equal(closeResult?.realizedPnl, 98); // $100 gross - $2 fee
    assert.equal(portfolio.getPositions().length, 0);
    assert.equal(portfolio.getTotalEquity(), 10098);
    assert.equal(portfolio.getTradeHistory().length, 1);
  });
});
