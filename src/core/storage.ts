import { AssetClass } from './types.js';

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
  executionType?: 'AUTONOMOUS' | 'MANUAL' | 'COPILOT';
}

export interface PersistentPlaybookRecord {
  id: string;
  name: string;
  rawText: string;
  target: 'ALL' | 'FOREX_STOCKS' | 'GOLD';
  active: boolean;
  createdAt: number;
}

export class StorageAdapter {
  private static trades: PersistentTradeRecord[] = [];
  private static playbooks: Map<string, PersistentPlaybookRecord> = new Map();
  private static activePlaybookId: string | null = null;
  private static hasVercelDb: boolean = false;

  public static initialize() {
    this.hasVercelDb = Boolean(process.env.POSTGRES_URL || process.env.DATABASE_URL || process.env.KV_REST_API_URL);
  }

  public static async saveTrade(trade: PersistentTradeRecord): Promise<void> {
    const record = { ...trade, id: trade.id ?? `trd_${Date.now()}_${Math.random().toString(36).substring(2, 6)}` };
    this.trades.push(record);
  }

  public static async getTrades(limit: number = 200): Promise<PersistentTradeRecord[]> {
    return this.trades.slice(-limit);
  }

  public static async savePlaybook(
    name: string,
    rawText: string,
    target: 'ALL' | 'FOREX_STOCKS' | 'GOLD' = 'ALL',
    id?: string
  ): Promise<PersistentPlaybookRecord> {
    const pbId = id ?? `pb_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const record: PersistentPlaybookRecord = {
      id: pbId,
      name,
      rawText,
      target,
      active: true,
      createdAt: Date.now()
    };

    // Mark others as inactive if set active
    for (const pb of this.playbooks.values()) {
      pb.active = false;
    }
    this.playbooks.set(pbId, record);
    this.activePlaybookId = pbId;
    return record;
  }

  public static async listPlaybooks(): Promise<PersistentPlaybookRecord[]> {
    return Array.from(this.playbooks.values()).sort((a, b) => b.createdAt - a.createdAt);
  }

  public static async getPlaybook(id: string): Promise<PersistentPlaybookRecord | null> {
    return this.playbooks.get(id) ?? null;
  }

  public static async deletePlaybook(id: string): Promise<boolean> {
    const deleted = this.playbooks.delete(id);
    if (this.activePlaybookId === id) {
      this.activePlaybookId = null;
    }
    return deleted;
  }

  public static async activatePlaybook(id: string): Promise<PersistentPlaybookRecord | null> {
    const pb = this.playbooks.get(id);
    if (!pb) return null;
    for (const item of this.playbooks.values()) {
      item.active = false;
    }
    pb.active = true;
    this.activePlaybookId = id;
    return pb;
  }

  public static async getActivePlaybook(): Promise<PersistentPlaybookRecord | null> {
    if (!this.activePlaybookId) return null;
    return this.playbooks.get(this.activePlaybookId) ?? null;
  }

  public static async clearActivePlaybook(): Promise<void> {
    for (const item of this.playbooks.values()) {
      item.active = false;
    }
    this.activePlaybookId = null;
  }
}
