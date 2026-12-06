import { BaseExchangeAdapter } from '../base.js';
import { AssetClass, Balance, Candle, Order, Position, Ticker, TimeFrame } from '../../core/types.js';
import { eventBus } from '../../core/events.js';

export interface AlpacaConfig {
  apiKey?: string;
  secretKey?: string;
  isPaper?: boolean;
}

export class AlpacaEquitiesAdapter extends BaseExchangeAdapter {
  public readonly exchangeId: string = 'alpaca';
  public readonly assetClass: AssetClass = 'EQUITY';
  private apiKey: string;
  private secretKey: string;
  private baseUrl: string;
  private dataUrl: string;

  constructor(config: AlpacaConfig = {}) {
    super(config.isPaper ?? true);
    this.apiKey = config.apiKey ?? process.env.ALPACA_API_KEY ?? '';
    this.secretKey = config.secretKey ?? process.env.ALPACA_SECRET_KEY ?? '';
    this.baseUrl = this.isPaper 
      ? 'https://paper-api.alpaca.markets' 
      : 'https://api.alpaca.markets';
    this.dataUrl = 'https://data.alpaca.markets/v2';
  }

  private getHeaders(): Record<string, string> {
    return {
      'APCA-API-KEY-ID': this.apiKey,
      'APCA-API-SECRET-KEY': this.secretKey,
      'Content-Type': 'application/json'
    };
  }

  public async initialize(): Promise<void> {
    if (!this.apiKey || !this.secretKey) {
      eventBus.emit('log', 'warn', 'Alpaca credentials not configured in env; running in mock/demo mode for Equities');
      return;
    }

    try {
      const res = await fetch(`${this.baseUrl}/v2/account`, {
        headers: this.getHeaders()
      });
      if (!res.ok) {
        throw new Error(`Alpaca auth failed with status ${res.status}: ${await res.text()}`);
      }
      const account = await res.json() as any;
      eventBus.emit('log', 'info', `Connected to Alpaca Equities (${this.isPaper ? 'PAPER' : 'LIVE'}). Buying power: $${account.buying_power}`);
    } catch (err: any) {
      eventBus.emit('log', 'error', `Alpaca initialization error: ${err.message}`);
    }
  }

  public async fetchTicker(symbol: string): Promise<Ticker> {
    if (!this.apiKey) {
      const simPrice = 185.50;
      return {
        symbol,
        assetClass: 'EQUITY',
        exchange: 'alpaca',
        bid: simPrice - 0.02,
        ask: simPrice + 0.02,
        last: simPrice,
        timestamp: Date.now()
      };
    }

    const res = await fetch(`${this.dataUrl}/stocks/${symbol}/trades/latest`, {
      headers: this.getHeaders()
    });
    const data = await res.json() as any;
    const price = data.trade?.p ?? 0;

    return {
      symbol,
      assetClass: 'EQUITY',
      exchange: 'alpaca',
      bid: price - 0.01,
      ask: price + 0.01,
      last: price,
      timestamp: new Date(data.trade?.t ?? Date.now()).getTime()
    };
  }

  public async fetchCandles(symbol: string, timeframe: TimeFrame, limit: number = 100): Promise<Candle[]> {
    if (!this.apiKey) {
      // Fallback simulated candle series for equities
      const candles: Candle[] = [];
      let price = 180;
      const now = Date.now();
      for (let i = limit; i >= 0; i--) {
        const timestamp = now - i * 60000;
        const change = (Math.random() - 0.48) * 0.8;
        const open = price;
        const close = open + change;
        const high = Math.max(open, close) + Math.random() * 0.4;
        const low = Math.min(open, close) - Math.random() * 0.4;
        candles.push({ timestamp, open, high, low, close, volume: Math.floor(Math.random() * 10000 + 2000) });
        price = close;
      }
      return candles;
    }

    const tfMap: Record<TimeFrame, string> = {
      '1m': '1Min',
      '5m': '5Min',
      '15m': '15Min',
      '1h': '1Hour',
      '4h': '4Hour',
      '1d': '1Day'
    };

    const res = await fetch(`${this.dataUrl}/stocks/${symbol}/bars?timeframe=${tfMap[timeframe]}&limit=${limit}`, {
      headers: this.getHeaders()
    });
    const data = await res.json() as any;
    const bars = data.bars ?? [];

    return bars.map((b: any) => ({
      timestamp: new Date(b.t).getTime(),
      open: b.o,
      high: b.h,
      low: b.l,
      close: b.c,
      volume: b.v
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
    if (!this.apiKey) {
      // Return simulated fill in demo mode
      const simOrder: Order = {
        id: `mock_alpaca_${Date.now()}`,
        symbol: orderRequest.symbol,
        assetClass: 'EQUITY',
        exchange: 'alpaca',
        side: orderRequest.side,
        type: orderRequest.type,
        price: orderRequest.price ?? 185.0,
        amount: orderRequest.amount,
        filled: orderRequest.amount,
        remaining: 0,
        cost: (orderRequest.price ?? 185.0) * orderRequest.amount,
        status: 'FILLED',
        timestamp: Date.now(),
        fee: 0 // US zero-commission equity trading
      };
      eventBus.emit('order:filled', simOrder);
      return simOrder;
    }

    const body: Record<string, any> = {
      symbol: orderRequest.symbol,
      qty: orderRequest.amount.toString(),
      side: orderRequest.side.toLowerCase(),
      type: orderRequest.type.toLowerCase(),
      time_in_force: 'day'
    };

    if (orderRequest.price) {
      body.limit_price = orderRequest.price.toString();
    }
    if (orderRequest.stopPrice) {
      body.stop_price = orderRequest.stopPrice.toString();
    }

    const res = await fetch(`${this.baseUrl}/v2/orders`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(body)
    });

    const data = await res.json() as any;
    const order: Order = {
      id: data.id,
      symbol: data.symbol,
      assetClass: 'EQUITY',
      exchange: 'alpaca',
      side: orderRequest.side,
      type: orderRequest.type,
      price: data.filled_avg_price ? Number(data.filled_avg_price) : orderRequest.price,
      amount: Number(data.qty),
      filled: Number(data.filled_qty ?? 0),
      remaining: Number(data.qty) - Number(data.filled_qty ?? 0),
      cost: Number(data.filled_qty ?? 0) * Number(data.filled_avg_price ?? 0),
      status: (data.status?.toUpperCase() as any) ?? 'OPEN',
      timestamp: new Date(data.created_at).getTime(),
      fee: 0
    };

    eventBus.emit('order:placed', order);
    return order;
  }

  public async cancelOrder(orderId: string, symbol: string): Promise<boolean> {
    if (!this.apiKey) return true;
    const res = await fetch(`${this.baseUrl}/v2/orders/${orderId}`, {
      method: 'DELETE',
      headers: this.getHeaders()
    });
    return res.ok;
  }

  public async fetchBalances(): Promise<Balance[]> {
    if (!this.apiKey) {
      return [{ currency: 'USD', free: 25000, used: 0, total: 25000 }];
    }

    const res = await fetch(`${this.baseUrl}/v2/account`, {
      headers: this.getHeaders()
    });
    const account = await res.json() as any;

    return [{
      currency: 'USD',
      free: Number(account.cash ?? 0),
      used: Number(account.portfolio_value ?? 0) - Number(account.cash ?? 0),
      total: Number(account.portfolio_value ?? 0)
    }];
  }

  public async fetchPositions(): Promise<Position[]> {
    if (!this.apiKey) return [];

    const res = await fetch(`${this.baseUrl}/v2/positions`, {
      headers: this.getHeaders()
    });
    const positions = await res.json() as any[];

    return positions.map(p => ({
      symbol: p.symbol,
      assetClass: 'EQUITY',
      exchange: 'alpaca',
      side: Number(p.qty) >= 0 ? 'LONG' : 'SHORT',
      entryPrice: Number(p.avg_entry_price),
      currentPrice: Number(p.current_price),
      amount: Math.abs(Number(p.qty)),
      unrealizedPnl: Number(p.unrealized_pl),
      unrealizedPnlPercent: Number(p.unrealized_plpc) * 100,
      realizedPnl: 0,
      updatedAt: Date.now()
    }));
  }
}
