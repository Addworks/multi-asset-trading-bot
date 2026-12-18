import { BaseExchangeAdapter } from '../base.js';
import { AssetClass, Balance, Candle, Order, Position, Ticker, TimeFrame } from '../../core/types.js';
import { eventBus } from '../../core/events.js';

export interface Mt5AdapterConfig {
  bridgeUrl?: string; // MT5 HTTP/WebSocket bridge endpoint (e.g. http://127.0.0.1:5000)
  apiKey?: string;
  isPractice?: boolean;
}

export class Mt5ExchangeAdapter extends BaseExchangeAdapter {
  public readonly exchangeId: string = 'mt5';
  public readonly assetClass: AssetClass = 'FOREX';
  private bridgeUrl: string;
  private apiKey: string;
  private connected: boolean = false;

  constructor(config: Mt5AdapterConfig = {}) {
    super(config.isPractice ?? true);
    this.bridgeUrl = config.bridgeUrl ?? process.env.MT5_BRIDGE_URL ?? 'http://127.0.0.1:5000';
    this.apiKey = config.apiKey ?? process.env.MT5_API_KEY ?? '';
  }

  private getHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    };
    if (this.apiKey) {
      headers['X-API-Key'] = this.apiKey;
    }
    return headers;
  }

  public async initialize(): Promise<void> {
    try {
      const res = await fetch(`${this.bridgeUrl}/api/health`, {
        headers: this.getHeaders(),
        signal: AbortSignal.timeout(3000)
      });
      if (res.ok) {
        const data = (await res.json()) as any;
        this.connected = true;
        eventBus.emit(
          'log',
          'info',
          `Connected to MT5 Bridge (${data.account || 'Demo'}, Broker: ${data.broker || 'MetaQuotes'})`
        );
      } else {
        throw new Error(`MT5 Bridge health check status ${res.status}`);
      }
    } catch (err: any) {
      this.connected = false;
      eventBus.emit(
        'log',
        'warn',
        `MT5 Bridge not reachable at ${this.bridgeUrl} (${err.message}). Running in mock/simulation mode.`
      );
    }
  }

  public async fetchTicker(symbol: string): Promise<Ticker> {
    if (!this.connected) {
      const last = 1.085;
      return {
        symbol,
        assetClass: 'FOREX',
        exchange: 'mt5',
        bid: 1.0849,
        ask: 1.0851,
        last,
        timestamp: Date.now()
      };
    }

    const res = await fetch(`${this.bridgeUrl}/api/ticker?symbol=${encodeURIComponent(symbol)}`, {
      headers: this.getHeaders()
    });
    const data = (await res.json()) as any;
    return {
      symbol,
      assetClass: 'FOREX',
      exchange: 'mt5',
      bid: Number(data.bid),
      ask: Number(data.ask),
      last: Number(data.last || (data.bid + data.ask) / 2),
      timestamp: data.timestamp || Date.now()
    };
  }

  public async fetchCandles(symbol: string, timeframe: TimeFrame, limit: number = 100): Promise<Candle[]> {
    if (!this.connected) {
      const candles: Candle[] = [];
      let price = 1.085;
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

    const res = await fetch(
      `${this.bridgeUrl}/api/candles?symbol=${encodeURIComponent(symbol)}&timeframe=${timeframe}&limit=${limit}`,
      { headers: this.getHeaders() }
    );
    const data = (await res.json()) as any;
    return (data.candles || []).map((c: any) => ({
      timestamp: Number(c.timestamp),
      open: Number(c.open),
      high: Number(c.high),
      low: Number(c.low),
      close: Number(c.close),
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
    if (!this.connected) {
      const mockOrder: Order = {
        id: `mock_mt5_${Date.now()}`,
        symbol: orderRequest.symbol,
        assetClass: 'FOREX',
        exchange: 'mt5',
        side: orderRequest.side,
        type: orderRequest.type,
        price: orderRequest.price ?? 1.085,
        amount: orderRequest.amount,
        filled: orderRequest.amount,
        remaining: 0,
        cost: (orderRequest.price ?? 1.085) * orderRequest.amount,
        status: 'FILLED',
        timestamp: Date.now(),
        fee: 0
      };
      eventBus.emit('order:filled', mockOrder);
      return mockOrder;
    }

    const res = await fetch(`${this.bridgeUrl}/api/orders`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({
        symbol: orderRequest.symbol,
        action: orderRequest.side,
        type: orderRequest.type,
        volume: orderRequest.amount,
        price: orderRequest.price,
        sl: orderRequest.stopPrice
      })
    });

    const data = (await res.json()) as any;
    const order: Order = {
      id: String(data.ticket || `mt5_${Date.now()}`),
      symbol: orderRequest.symbol,
      assetClass: 'FOREX',
      exchange: 'mt5',
      side: orderRequest.side,
      type: orderRequest.type,
      price: Number(data.price || orderRequest.price || 0),
      amount: orderRequest.amount,
      filled: data.success ? orderRequest.amount : 0,
      remaining: data.success ? 0 : orderRequest.amount,
      cost: Number(data.price || 0) * orderRequest.amount,
      status: data.success ? 'FILLED' : 'REJECTED',
      timestamp: Date.now(),
      fee: Number(data.commission || 0)
    };

    eventBus.emit(data.success ? 'order:filled' : 'log', order);
    return order;
  }

  public async cancelOrder(orderId: string, symbol: string): Promise<boolean> {
    if (!this.connected) return true;
    const res = await fetch(`${this.bridgeUrl}/api/orders/${orderId}`, {
      method: 'DELETE',
      headers: this.getHeaders()
    });
    return res.ok;
  }

  public async fetchBalances(): Promise<Balance[]> {
    if (!this.connected) {
      return [{ currency: 'USD', free: 100000, used: 0, total: 100000 }];
    }

    const res = await fetch(`${this.bridgeUrl}/api/account`, { headers: this.getHeaders() });
    const data = (await res.json()) as any;
    return [
      {
        currency: data.currency || 'USD',
        free: Number(data.freeMargin || data.equity || 0),
        used: Number(data.margin || 0),
        total: Number(data.balance || 0)
      }
    ];
  }

  public async fetchPositions(): Promise<Position[]> {
    if (!this.connected) return [];

    const res = await fetch(`${this.bridgeUrl}/api/positions`, { headers: this.getHeaders() });
    const data = (await res.json()) as any;
    return (data.positions || []).map((p: any) => ({
      symbol: String(p.symbol),
      assetClass: 'FOREX',
      exchange: 'mt5',
      side: p.type === 'BUY' ? 'LONG' : 'SHORT',
      entryPrice: Number(p.openPrice),
      currentPrice: Number(p.currentPrice),
      amount: Number(p.volume),
      unrealizedPnl: Number(p.profit),
      unrealizedPnlPercent: 0,
      realizedPnl: 0,
      updatedAt: Date.now()
    }));
  }
}
