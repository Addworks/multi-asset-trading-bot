import { BaseExchangeAdapter } from '../base.js';
import { AssetClass, Balance, Candle, Order, Position, Ticker, TimeFrame } from '../../core/types.js';
import { eventBus } from '../../core/events.js';

export interface ForexAdapterConfig {
  accountId?: string;
  apiToken?: string;
  isPractice?: boolean;
}

export class ForexOandaAdapter extends BaseExchangeAdapter {
  public readonly exchangeId: string = 'oanda';
  public readonly assetClass: AssetClass = 'FOREX';
  private accountId: string;
  private apiToken: string;
  private baseUrl: string;

  constructor(config: ForexAdapterConfig = {}) {
    super(config.isPractice ?? true);
    this.accountId = config.accountId ?? process.env.OANDA_ACCOUNT_ID ?? '';
    this.apiToken = config.apiToken ?? process.env.OANDA_API_TOKEN ?? '';
    this.baseUrl = this.isPaper
      ? 'https://api-fxpractice.oanda.com/v3'
      : 'https://api-fxtrade.oanda.com/v3';
  }

  private getHeaders(): Record<string, string> {
    return {
      'Authorization': `Bearer ${this.apiToken}`,
      'Content-Type': 'application/json'
    };
  }

  public async initialize(): Promise<void> {
    if (!this.apiToken || !this.accountId) {
      eventBus.emit('log', 'warn', 'OANDA credentials not configured; running in mock/demo mode for Forex');
      return;
    }

    try {
      const res = await fetch(`${this.baseUrl}/accounts/${this.accountId}/summary`, {
        headers: this.getHeaders()
      });
      if (!res.ok) {
        throw new Error(`OANDA auth failed: ${res.statusText}`);
      }
      const data = await res.json() as any;
      eventBus.emit('log', 'info', `Connected to OANDA Forex (${this.isPaper ? 'PRACTICE' : 'LIVE'}). Balance: $${data.account.balance}`);
    } catch (err: any) {
      eventBus.emit('log', 'error', `Forex adapter init error: ${err.message}`);
    }
  }

  public async fetchTicker(symbol: string): Promise<Ticker> {
    const formattedSymbol = symbol.replace('/', '_');
    if (!this.apiToken) {
      const last = 1.0850;
      return {
        symbol,
        assetClass: 'FOREX',
        exchange: 'oanda',
        bid: 1.0849,
        ask: 1.0851,
        last,
        timestamp: Date.now()
      };
    }

    const res = await fetch(`${this.baseUrl}/accounts/${this.accountId}/pricing?instruments=${formattedSymbol}`, {
      headers: this.getHeaders()
    });
    const data = await res.json() as any;
    const priceObj = data.prices?.[0];
    const bid = Number(priceObj?.bids?.[0]?.price ?? 1.0);
    const ask = Number(priceObj?.asks?.[0]?.price ?? 1.0);

    return {
      symbol,
      assetClass: 'FOREX',
      exchange: 'oanda',
      bid,
      ask,
      last: (bid + ask) / 2,
      timestamp: Date.now()
    };
  }

  public async fetchCandles(symbol: string, timeframe: TimeFrame, limit: number = 100): Promise<Candle[]> {
    const formattedSymbol = symbol.replace('/', '_');
    if (!this.apiToken) {
      const candles: Candle[] = [];
      let price = 1.0850;
      const now = Date.now();
      for (let i = limit; i >= 0; i--) {
        const timestamp = now - i * 60000;
        const change = (Math.random() - 0.5) * 0.0008;
        const open = price;
        const close = open + change;
        const high = Math.max(open, close) + Math.random() * 0.0003;
        const low = Math.min(open, close) - Math.random() * 0.0003;
        candles.push({ timestamp, open, high, low, close, volume: Math.floor(Math.random() * 1000 + 100) });
        price = close;
      }
      return candles;
    }

    const tfMap: Record<TimeFrame, string> = {
      '1m': 'M1',
      '5m': 'M5',
      '15m': 'M15',
      '1h': 'H1',
      '4h': 'H4',
      '1d': 'D'
    };

    const res = await fetch(
      `${this.baseUrl}/instruments/${formattedSymbol}/candles?granularity=${tfMap[timeframe]}&count=${limit}&price=M`,
      { headers: this.getHeaders() }
    );
    const data = await res.json() as any;
    const rawCandles = data.candles ?? [];

    return rawCandles.map((c: any) => ({
      timestamp: new Date(c.time).getTime(),
      open: Number(c.mid.o),
      high: Number(c.mid.h),
      low: Number(c.mid.l),
      close: Number(c.mid.c),
      volume: Number(c.volume)
    }));
  }

  public async createOrder(orderRequest: {
    symbol: string;
    side: 'BUY' | 'SELL';
    type: 'MARKET' | 'LIMIT' | 'STOP_LOSS' | 'TAKE_PROFIT';
    amount: number;
    price?: number;
    stopPrice?: number;
  }): Promise<Order> {
    const formattedSymbol = orderRequest.symbol.replace('/', '_');
    const units = (orderRequest.side === 'BUY' ? 1 : -1) * Math.round(orderRequest.amount);

    if (!this.apiToken) {
      const mockOrder: Order = {
        id: `mock_forex_${Date.now()}`,
        symbol: orderRequest.symbol,
        assetClass: 'FOREX',
        exchange: 'oanda',
        side: orderRequest.side,
        type: orderRequest.type,
        price: orderRequest.price ?? 1.0850,
        amount: orderRequest.amount,
        filled: orderRequest.amount,
        remaining: 0,
        cost: (orderRequest.price ?? 1.0850) * orderRequest.amount,
        status: 'FILLED',
        timestamp: Date.now(),
        fee: 0.50
      };
      eventBus.emit('order:filled', mockOrder);
      return mockOrder;
    }

    const body: Record<string, any> = {
      order: {
        units: units.toString(),
        instrument: formattedSymbol,
        timeInForce: 'FOK',
        type: orderRequest.type === 'LIMIT' ? 'LIMIT' : 'MARKET',
        positionFill: 'DEFAULT'
      }
    };

    if (orderRequest.price && orderRequest.type === 'LIMIT') {
      body.order.price = orderRequest.price.toFixed(5);
    }

    const res = await fetch(`${this.baseUrl}/accounts/${this.accountId}/orders`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(body)
    });

    const data = await res.json() as any;
    const fill = data.orderFillTransaction;

    const order: Order = {
      id: fill?.id ?? data.orderCreateTransaction?.id ?? `oanda_${Date.now()}`,
      symbol: orderRequest.symbol,
      assetClass: 'FOREX',
      exchange: 'oanda',
      side: orderRequest.side,
      type: orderRequest.type,
      price: fill ? Number(fill.price) : orderRequest.price,
      amount: orderRequest.amount,
      filled: fill ? orderRequest.amount : 0,
      remaining: fill ? 0 : orderRequest.amount,
      cost: fill ? Number(fill.price) * orderRequest.amount : 0,
      status: fill ? 'FILLED' : 'OPEN',
      timestamp: Date.now(),
      fee: fill ? Number(fill.commission ?? 0) : 0
    };

    eventBus.emit(fill ? 'order:filled' : 'order:placed', order);
    return order;
  }

  public async cancelOrder(orderId: string, symbol: string): Promise<boolean> {
    if (!this.apiToken) return true;
    const res = await fetch(`${this.baseUrl}/accounts/${this.accountId}/orders/${orderId}/cancel`, {
      method: 'PUT',
      headers: this.getHeaders()
    });
    return res.ok;
  }

  public async fetchBalances(): Promise<Balance[]> {
    if (!this.apiToken) {
      return [{ currency: 'USD', free: 50000, used: 0, total: 50000 }];
    }

    const res = await fetch(`${this.baseUrl}/accounts/${this.accountId}/summary`, {
      headers: this.getHeaders()
    });
    const data = await res.json() as any;
    const acct = data.account;

    return [{
      currency: acct.currency ?? 'USD',
      free: Number(acct.marginAvailable ?? 0),
      used: Number(acct.marginUsed ?? 0),
      total: Number(acct.balance ?? 0)
    }];
  }

  public async fetchPositions(): Promise<Position[]> {
    if (!this.apiToken) return [];

    const res = await fetch(`${this.baseUrl}/accounts/${this.accountId}/openPositions`, {
      headers: this.getHeaders()
    });
    const data = await res.json() as any;
    const positions: Position[] = [];

    for (const p of data.positions ?? []) {
      const longUnits = Number(p.long?.units ?? 0);
      const shortUnits = Number(p.short?.units ?? 0);
      const isLong = longUnits > 0;
      const amount = isLong ? longUnits : Math.abs(shortUnits);
      const entryPrice = isLong ? Number(p.long.averagePrice) : Number(p.short.averagePrice);
      const pl = isLong ? Number(p.long.unrealizedPL) : Number(p.short.unrealizedPL);

      positions.push({
        symbol: p.instrument.replace('_', '/'),
        assetClass: 'FOREX',
        exchange: 'oanda',
        side: isLong ? 'LONG' : 'SHORT',
        entryPrice,
        currentPrice: entryPrice,
        amount,
        unrealizedPnl: pl,
        unrealizedPnlPercent: 0,
        realizedPnl: Number(p.marginUsed ?? 0),
        updatedAt: Date.now()
      });
    }

    return positions;
  }
}
