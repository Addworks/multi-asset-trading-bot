import { AssetClass, Balance, Position, TradeRecord } from './types.js';
import { eventBus } from './events.js';

export class PortfolioTracker {
  private initialCapital: number;
  private balances: Map<string, Balance> = new Map(); // key: currency or exchange:currency
  private positions: Map<string, Position> = new Map(); // key: symbol
  private tradeHistory: TradeRecord[] = [];

  constructor(initialCapital: number = 0, baseCurrency: string = 'USD') {
    this.initialCapital = initialCapital;
    this.setBalance(baseCurrency, initialCapital, 0);
  }

  public setInitialCapital(capital: number): void {
    this.initialCapital = capital;
  }

  public setBalance(currency: string, free: number, used: number = 0): void {
    this.balances.set(currency, {
      currency,
      free,
      used,
      total: free + used
    });
  }

  public getBalance(currency: string = 'USD'): Balance {
    return this.balances.get(currency) ?? {
      currency,
      free: 0,
      used: 0,
      total: 0
    };
  }

  public getAllBalances(): Balance[] {
    return Array.from(this.balances.values());
  }

  public getPositions(): Position[] {
    return Array.from(this.positions.values());
  }

  public getPosition(symbol: string): Position | undefined {
    return this.positions.get(symbol);
  }

  public getTradeHistory(): TradeRecord[] {
    return [...this.tradeHistory];
  }

  public updateMarketPrice(symbol: string, currentPrice: number): void {
    const position = this.positions.get(symbol);
    if (!position) return;

    position.currentPrice = currentPrice;
    const priceDiff = position.side === 'LONG'
      ? currentPrice - position.entryPrice
      : position.entryPrice - currentPrice;

    position.unrealizedPnl = priceDiff * position.amount;
    position.unrealizedPnlPercent = (priceDiff / position.entryPrice) * 100;
    position.updatedAt = Date.now();

    eventBus.emit('position:updated', { ...position });
  }

  public openPosition(
    symbol: string,
    assetClass: AssetClass,
    exchange: string,
    side: 'LONG' | 'SHORT',
    amount: number,
    entryPrice: number,
    stopLoss?: number,
    takeProfit?: number
  ): Position {
    const cost = amount * entryPrice;
    const baseBal = this.getBalance('USD');

    // Deduct cost from free balance
    this.setBalance('USD', Math.max(0, baseBal.free - cost), baseBal.used + cost);

    const position: Position = {
      symbol,
      assetClass,
      exchange,
      side,
      entryPrice,
      currentPrice: entryPrice,
      amount,
      unrealizedPnl: 0,
      unrealizedPnlPercent: 0,
      realizedPnl: 0,
      stopLoss,
      takeProfit,
      updatedAt: Date.now()
    };

    this.positions.set(symbol, position);
    eventBus.emit('position:opened', { ...position });
    return position;
  }

  public closePosition(symbol: string, exitPrice: number, fee: number = 0, reason: string = 'Strategy exit'): { position: Position; realizedPnl: number } | null {
    const position = this.positions.get(symbol);
    if (!position) return null;

    const priceDiff = position.side === 'LONG'
      ? exitPrice - position.entryPrice
      : position.entryPrice - exitPrice;

    const grossPnl = priceDiff * position.amount;
    const netPnl = grossPnl - fee;
    const returnedCapital = (position.amount * position.entryPrice) + netPnl;

    const baseBal = this.getBalance('USD');
    const usedDeduction = position.amount * position.entryPrice;
    this.setBalance('USD', baseBal.free + returnedCapital, Math.max(0, baseBal.used - usedDeduction));

    position.realizedPnl = netPnl;
    position.unrealizedPnl = 0;
    position.currentPrice = exitPrice;

    // Record trade
    const trade: TradeRecord = {
      id: `trade_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      symbol: position.symbol,
      assetClass: position.assetClass,
      exchange: position.exchange,
      side: position.side === 'LONG' ? 'SELL' : 'BUY',
      price: exitPrice,
      amount: position.amount,
      cost: exitPrice * position.amount,
      fee,
      pnl: netPnl,
      timestamp: Date.now(),
      reason
    };

    this.tradeHistory.push(trade);
    this.positions.delete(symbol);

    eventBus.emit('position:closed', { ...position }, netPnl);
    eventBus.emit('trade:executed', trade);

    return { position, realizedPnl: netPnl };
  }

  public getTotalEquity(): number {
    const baseBal = this.getBalance('USD');
    let totalUnrealized = 0;
    for (const pos of this.positions.values()) {
      totalUnrealized += pos.unrealizedPnl;
    }
    return baseBal.free + baseBal.used + totalUnrealized;
  }

  public getSummary() {
    const equity = this.getTotalEquity();
    const startingCap = this.initialCapital > 0 ? this.initialCapital : equity;
    const netPnl = equity - startingCap;
    const returnPct = startingCap > 0 ? ((equity - startingCap) / startingCap) * 100 : 0;

    return {
      initialCapital: startingCap,
      currentEquity: equity,
      netPnl,
      returnPercent: returnPct,
      openPositionsCount: this.positions.size,
      totalTradesCount: this.tradeHistory.length,
      balances: this.getAllBalances(),
      positions: this.getPositions()
    };
  }
}
