export type AssetClass = 'CRYPTO' | 'EQUITY' | 'FOREX' | 'COMMODITY';

export type OrderSide = 'BUY' | 'SELL';

export type OrderType = 'MARKET' | 'LIMIT' | 'STOP_LOSS' | 'TAKE_PROFIT';

export type OrderStatus = 'PENDING' | 'OPEN' | 'FILLED' | 'CANCELLED' | 'REJECTED';

export type TimeFrame = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';

export interface Candle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Ticker {
  symbol: string;
  assetClass: AssetClass;
  exchange: string;
  bid: number;
  ask: number;
  last: number;
  timestamp: number;
}

export interface Order {
  id: string;
  symbol: string;
  assetClass: AssetClass;
  exchange: string;
  side: OrderSide;
  type: OrderType;
  price?: number;
  amount: number;
  filled: number;
  remaining: number;
  cost: number;
  status: OrderStatus;
  timestamp: number;
  fee: number;
  stopPrice?: number;
}

export interface Position {
  symbol: string;
  assetClass: AssetClass;
  exchange: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  currentPrice: number;
  amount: number;
  unrealizedPnl: number;
  unrealizedPnlPercent: number;
  realizedPnl: number;
  stopLoss?: number;
  takeProfit?: number;
  updatedAt: number;
}

export interface Balance {
  currency: string;
  free: number;
  used: number;
  total: number;
}

export interface TradeRecord {
  id: string;
  symbol: string;
  assetClass: AssetClass;
  exchange: string;
  side: OrderSide;
  price: number;
  amount: number;
  cost: number;
  fee: number;
  pnl?: number;
  timestamp: number;
  reason?: string;
}

export interface Signal {
  symbol: string;
  assetClass: AssetClass;
  action: 'BUY' | 'SELL' | 'HOLD' | 'CLOSE';
  confidence: number; // 0 to 1
  reason: string;
  targetPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  indicators?: Record<string, number | string>;
  meta?: Record<string, any>;
}

export interface RiskSettings {
  maxPositionSizeUsd: number;
  maxDrawdownPercent: number;
  defaultStopLossPercent: number;
  defaultTakeProfitPercent: number;
  maxOpenPositions?: number;
  riskPerTradePercent: number;
  dailyLossLimitUsd: number;
  slippageTolerancePercent: number;
  maxCurrencyCorrelationCount?: number;
}

export interface BacktestConfig {
  symbol: string;
  assetClass: AssetClass;
  timeframe: TimeFrame;
  initialBalance: number;
  makerFeePercent: number;
  takerFeePercent: number;
  slippagePercent: number;
  startDate?: string;
  endDate?: string;
}

export interface BacktestResult {
  symbol: string;
  assetClass: AssetClass;
  initialBalance: number;
  finalBalance: number;
  netProfit: number;
  returnPercent: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  profitFactor: number;
  maxDrawdown: number;
  maxDrawdownPercent: number;
  sharpeRatio: number;
  sortinoRatio: number;
  equityCurve: Array<{ timestamp: number; equity: number }>;
  trades: TradeRecord[];
}
