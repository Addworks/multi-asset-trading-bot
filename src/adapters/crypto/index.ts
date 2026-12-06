import ccxt, { Exchange } from 'ccxt';
import { BaseExchangeAdapter } from '../base.js';
import { AssetClass, Balance, Candle, Order, Position, Ticker, TimeFrame } from '../../core/types.js';
import { eventBus } from '../../core/events.js';

export interface CryptoAdapterConfig {
  exchangeId: 'binance' | 'bybit' | 'coinbase' | 'okx' | 'kraken' | string;
  apiKey?: string;
  secret?: string;
  password?: string; // e.g. for OKX/Kucoin
  sandboxMode?: boolean;
}

export class CryptoCcxtAdapter extends BaseExchangeAdapter {
  public readonly exchangeId: string;
  public readonly assetClass: AssetClass = 'CRYPTO';
  private exchange: Exchange;

  constructor(config: CryptoAdapterConfig) {
    super(config.sandboxMode ?? false);
    this.exchangeId = config.exchangeId;

    const ExchangeClass = (ccxt as any)[config.exchangeId];
    if (!ExchangeClass) {
      throw new Error(`CCXT exchange "${config.exchangeId}" is not supported or not recognized.`);
    }

    this.exchange = new ExchangeClass({
      apiKey: config.apiKey,
      secret: config.secret,
      password: config.password,
      enableRateLimit: true,
      options: {
        defaultType: 'spot'
      }
    });

    if (config.sandboxMode && this.exchange.setSandboxMode) {
      this.exchange.setSandboxMode(true);
    }
  }

  public async initialize(): Promise<void> {
    try {
      await this.exchange.loadMarkets();
      const marketCount = this.exchange.markets ? Object.keys(this.exchange.markets).length : 0;
      eventBus.emit('log', 'info', `Connected to Crypto Exchange: ${this.exchangeId} (${marketCount} markets loaded)`);
    } catch (err: any) {
      eventBus.emit('log', 'error', `Failed to initialize CCXT exchange ${this.exchangeId}: ${err.message}`);
      throw err;
    }
  }

  public async fetchTicker(symbol: string): Promise<Ticker> {
    const rawTicker = await this.exchange.fetchTicker(symbol);
    return {
      symbol,
      assetClass: 'CRYPTO',
      exchange: this.exchangeId,
      bid: rawTicker.bid ?? rawTicker.last ?? 0,
      ask: rawTicker.ask ?? rawTicker.last ?? 0,
      last: rawTicker.last ?? 0,
      timestamp: rawTicker.timestamp ?? Date.now()
    };
  }

  public async fetchCandles(symbol: string, timeframe: TimeFrame, limit: number = 100): Promise<Candle[]> {
    const ohlcv = await this.exchange.fetchOHLCV(symbol, timeframe, undefined, limit);
    return ohlcv.map(([timestamp, open, high, low, close, volume]) => ({
      timestamp: Number(timestamp),
      open: Number(open),
      high: Number(high),
      low: Number(low),
      close: Number(close),
      volume: Number(volume)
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
    const side = orderRequest.side.toLowerCase() as 'buy' | 'sell';
    const type = orderRequest.type.toLowerCase() as 'market' | 'limit';
    
    const rawOrder = await this.exchange.createOrder(
      orderRequest.symbol,
      type,
      side,
      orderRequest.amount,
      orderRequest.price
    );

    const order: Order = {
      id: rawOrder.id ?? `ccxt_${Date.now()}`,
      symbol: orderRequest.symbol,
      assetClass: 'CRYPTO',
      exchange: this.exchangeId,
      side: orderRequest.side,
      type: orderRequest.type,
      price: rawOrder.price ?? orderRequest.price ?? 0,
      amount: rawOrder.amount ?? orderRequest.amount,
      filled: rawOrder.filled ?? 0,
      remaining: rawOrder.remaining ?? (rawOrder.amount ?? orderRequest.amount),
      cost: rawOrder.cost ?? 0,
      status: (rawOrder.status?.toUpperCase() as any) ?? 'OPEN',
      timestamp: rawOrder.timestamp ?? Date.now(),
      fee: rawOrder.fee?.cost ?? 0,
      stopPrice: orderRequest.stopPrice
    };

    if (order.status === 'FILLED') {
      eventBus.emit('order:filled', order);
    } else {
      eventBus.emit('order:placed', order);
    }

    return order;
  }

  public async cancelOrder(orderId: string, symbol: string): Promise<boolean> {
    try {
      await this.exchange.cancelOrder(orderId, symbol);
      return true;
    } catch (err: any) {
      eventBus.emit('log', 'warn', `Cancel order ${orderId} failed: ${err.message}`);
      return false;
    }
  }

  public async fetchBalances(): Promise<Balance[]> {
    const rawBal = await this.exchange.fetchBalance();
    const balances: Balance[] = [];

    for (const [curr, total] of Object.entries(rawBal.total ?? {})) {
      if (typeof total === 'number' && total > 0) {
        balances.push({
          currency: curr,
          free: Number((rawBal as any)[curr]?.free ?? 0),
          used: Number((rawBal as any)[curr]?.used ?? 0),
          total: Number(total)
        });
      }
    }

    return balances;
  }

  public async fetchPositions(): Promise<Position[]> {
    if (this.exchange.has['fetchPositions']) {
      const rawPositions = await this.exchange.fetchPositions();
      return rawPositions.map((p: any) => ({
        symbol: p.symbol,
        assetClass: 'CRYPTO',
        exchange: this.exchangeId,
        side: (p.side?.toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG'),
        entryPrice: Number(p.entryPrice ?? 0),
        currentPrice: Number(p.markPrice ?? p.entryPrice ?? 0),
        amount: Math.abs(Number(p.contracts ?? p.amount ?? 0)),
        unrealizedPnl: Number(p.unrealizedPnl ?? 0),
        unrealizedPnlPercent: Number(p.percentage ?? 0),
        realizedPnl: Number(p.realizedPnl ?? 0),
        updatedAt: Date.now()
      }));
    }
    return [];
  }
}
