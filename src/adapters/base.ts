import { AssetClass, Balance, Candle, Order, Position, Ticker, TimeFrame } from '../core/types.js';

export interface IExchangeAdapter {
  readonly exchangeId: string;
  readonly assetClass: AssetClass;
  readonly isPaper: boolean;

  initialize(): Promise<void>;
  
  fetchTicker(symbol: string): Promise<Ticker>;
  fetchCandles(symbol: string, timeframe: TimeFrame, limit?: number): Promise<Candle[]>;
  
  createOrder(order: {
    symbol: string;
    side: 'BUY' | 'SELL';
    type: 'MARKET' | 'LIMIT' | 'STOP_LOSS' | 'TAKE_PROFIT';
    amount: number;
    price?: number;
    stopPrice?: number;
  }): Promise<Order>;
  
  cancelOrder(orderId: string, symbol: string): Promise<boolean>;
  
  fetchBalances(): Promise<Balance[]>;
  fetchPositions(): Promise<Position[]>;

  subscribeTicker?(symbol: string, callback: (ticker: Ticker) => void): void;
  subscribeCandle?(symbol: string, timeframe: TimeFrame, callback: (candle: Candle) => void): void;
  
  disconnect?(): Promise<void>;
}

export abstract class BaseExchangeAdapter implements IExchangeAdapter {
  public abstract readonly exchangeId: string;
  public abstract readonly assetClass: AssetClass;
  public readonly isPaper: boolean;

  constructor(isPaper: boolean = false) {
    this.isPaper = isPaper;
  }

  public abstract initialize(): Promise<void>;
  public abstract fetchTicker(symbol: string): Promise<Ticker>;
  public abstract fetchCandles(symbol: string, timeframe: TimeFrame, limit?: number): Promise<Candle[]>;
  public abstract createOrder(order: {
    symbol: string;
    side: 'BUY' | 'SELL';
    type: 'MARKET' | 'LIMIT' | 'STOP_LOSS' | 'TAKE_PROFIT';
    amount: number;
    price?: number;
    stopPrice?: number;
  }): Promise<Order>;
  public abstract cancelOrder(orderId: string, symbol: string): Promise<boolean>;
  public abstract fetchBalances(): Promise<Balance[]>;
  public abstract fetchPositions(): Promise<Position[]>;
}
