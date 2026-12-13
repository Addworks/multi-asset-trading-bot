import { AssetClass, Signal } from './types.js';

export interface PersistentTradeRecord {
  id?: string;
  symbol: string;
  assetClass: AssetClass;
  side: 'BUY' | 'SELL';
  price: number;
  amount: number;
  cost: number;
  fee: number;
  pnl?: number;
  reason?: string;
  timestamp: number;
}

export interface PersistentPlaybookRecord {
  id?: string;
  name: string;
  rawText: string;
  target: 'ALL' | 'FOREX_STOCKS' | 'GOLD';
  active: boolean;
  createdAt: number;
}

export class StorageAdapter {
  private static trades: PersistentTradeRecord[] = [];
  private static playbooks: PersistentPlaybookRecord[] = [];
  private static activePlaybook: PersistentPlaybookRecord | null = null;
  private static hasVercelDb: boolean = false;

  public static initialize() {
    this.hasVercelDb = Boolean(process.env.POSTGRES_URL || process.env.DATABASE_URL || process.env.KV_REST_API_URL);
  }

  public static async saveTrade(trade: PersistentTradeRecord): Promise<void> {
    const record = { ...trade, id: trade.id ?? `trd_${Date.now()}_${Math.random().toString(36).substring(2, 6)}` };
    this.trades.push(record);
  }

  public static async getTrades(limit: number = 100): Promise<PersistentTradeRecord[]> {
    return this.trades.slice(-limit);
  }

  public static async savePlaybook(name: string, rawText: string, target: 'ALL' | 'FOREX_STOCKS' | 'GOLD' = 'ALL'): Promise<PersistentPlaybookRecord> {
    const record: PersistentPlaybookRecord = {
      id: `pb_${Date.now()}`,
      name,
      rawText,
      target,
      active: true,
      createdAt: Date.now()
    };
    this.playbooks.push(record);
    this.activePlaybook = record;
    return record;
  }

  public static async getActivePlaybook(): Promise<PersistentPlaybookRecord | null> {
    return this.activePlaybook;
  }

  public static async clearActivePlaybook(): Promise<void> {
    this.activePlaybook = null;
  }
}
