import { EventEmitter } from 'node:events';
import { Candle, Order, Position, Signal, Ticker, TradeRecord } from './types.js';

export interface BotEvents {
  // Market events
  'ticker': [ticker: Ticker];
  'candle': [candle: Candle, symbol: string];
  
  // Strategy events
  'signal': [signal: Signal];
  'mtf:snapshot': [snapshot: any];
  
  // Execution events
  'order:placed': [order: Order];
  'order:filled': [order: Order];
  'order:cancelled': [order: Order];
  'order:rejected': [orderId: string, reason: string];
  
  // Portfolio & Position events
  'position:opened': [position: Position];
  'position:updated': [position: Position];
  'position:closed': [position: Position, pnl: number];
  'trade:executed': [trade: TradeRecord];
  
  // Risk management events
  'risk:breach': [rule: string, details: string];
  'risk:circuit_breaker': [active: boolean, reason: string];
  
  // System events
  'log': [level: 'info' | 'warn' | 'error' | 'success', message: string, meta?: any];
}

export class BotEventBus {
  private static instance: BotEventBus;
  private emitter: EventEmitter;

  private constructor() {
    this.emitter = new EventEmitter();
    this.emitter.setMaxListeners(50);
  }

  public static getInstance(): BotEventBus {
    if (!BotEventBus.instance) {
      BotEventBus.instance = new BotEventBus();
    }
    return BotEventBus.instance;
  }

  public on<K extends keyof BotEvents>(event: K, listener: (...args: BotEvents[K]) => void): this {
    this.emitter.on(event, listener as any);
    return this;
  }

  public once<K extends keyof BotEvents>(event: K, listener: (...args: BotEvents[K]) => void): this {
    this.emitter.once(event, listener as any);
    return this;
  }

  public off<K extends keyof BotEvents>(event: K, listener: (...args: BotEvents[K]) => void): this {
    this.emitter.off(event, listener as any);
    return this;
  }

  public emit<K extends keyof BotEvents>(event: K, ...args: BotEvents[K]): boolean {
    return this.emitter.emit(event, ...args);
  }
}

export const eventBus = BotEventBus.getInstance();
