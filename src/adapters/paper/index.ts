import { BaseExchangeAdapter } from '../base.js';
import { AssetClass, Balance, Candle, Order, Position, Ticker, TimeFrame } from '../../core/types.js';
import { eventBus } from '../../core/events.js';
import { TimeframeAggregator } from '../../core/mtf.js';

export class PaperExchangeAdapter extends BaseExchangeAdapter {
  public readonly exchangeId: string;
  public readonly assetClass: AssetClass;
  private balances: Map<string, Balance> = new Map();
  private openOrders: Map<string, Order> = new Map();
  private positions: Map<string, Position> = new Map();
  private marketPrices: Map<string, number> = new Map();
  private takerFeeRate: number;
  private makerFeeRate: number;
  private slippageRate: number;

  constructor(
    exchangeId: string = 'paper_exchange',
    assetClass: AssetClass = 'CRYPTO',
    initialUsdBalance: number = 100000,
    takerFeeRate: number = 0.0005, // 0.05%
    makerFeeRate: number = 0.0002, // 0.02%
    slippageRate: number = 0.0002  // 0.02%
  ) {
    super(true);
    this.exchangeId = exchangeId;
    this.assetClass = assetClass;
    this.takerFeeRate = takerFeeRate;
    this.makerFeeRate = makerFeeRate;
    this.slippageRate = slippageRate;

    this.balances.set('USD', {
      currency: 'USD',
      free: initialUsdBalance,
      used: 0,
      total: initialUsdBalance
    });
  }

  public async initialize(): Promise<void> {
    eventBus.emit('log', 'info', `Initialized Paper Exchange Adapter [${this.exchangeId}] for ${this.assetClass}`);
  }

  public setMarketPrice(symbol: string, price: number): void {
    this.marketPrices.set(symbol, price);
    this.checkPendingOrders(symbol, price);
    this.updatePositionPrices(symbol, price);
  }

  public async fetchTicker(symbol: string): Promise<Ticker> {
    const last = this.marketPrices.get(symbol) ?? 100;
    const spread = last * 0.0001;
    return {
      symbol,
      assetClass: this.assetClass,
      exchange: this.exchangeId,
      last,
      bid: last - spread / 2,
      ask: last + spread / 2,
      timestamp: Date.now()
    };
  }

  private getDefaultSeedPrice(symbol: string): number {
    const s = symbol.toUpperCase();
    if (s.includes('XAU') || s.includes('GOLD')) return 2650;
    if (s.includes('BTC')) return 65000;
    if (s.includes('ETH')) return 3400;
    if (s.includes('SOL')) return 145;
    if (s.includes('BNB')) return 590;
    if (s === 'AAPL') return 185;
    if (s === 'TSLA') return 220;
    if (s === 'SPY') return 540;
    if (s === 'NVDA') return 130;
    if (s === 'QQQ') return 470;
    if (s === 'US30') return 41000;
    if (s.includes('JPY')) return 152.5;
    if (s.includes('CHF')) return 0.8820;
    if (s.includes('CAD')) return 1.3950;
    if (s.includes('AUD')) return 0.6520;
    if (s.includes('NZD')) return 0.5910;
    if (s.includes('GBP')) return 1.2650;
    if (s.includes('EUR')) return 1.0850;
    return this.assetClass === 'CRYPTO' ? 1000 : this.assetClass === 'EQUITY' ? 180 : 1.1;
  }

  public async fetchCandles(symbol: string, timeframe: TimeFrame, limit: number = 100): Promise<Candle[]> {
    // Generate realistic simulated OHLCV history if not provided from external feed
    const candles: Candle[] = [];
    let currentPrice = this.marketPrices.get(symbol) ?? this.getDefaultSeedPrice(symbol);
    const intervalMs = TimeframeAggregator.getIntervalMs(timeframe);
    const now = Date.now();

    for (let i = limit; i >= 0; i--) {
      const timestamp = now - i * intervalMs;
      const volatility = currentPrice * 0.003;
      const change = (Math.random() - 0.49) * volatility;
      const open = currentPrice;
      const close = open + change;
      const high = Math.max(open, close) + Math.random() * volatility * 0.5;
      const low = Math.min(open, close) - Math.random() * volatility * 0.5;
      const volume = Math.floor(Math.random() * 50000 + 10000);

      candles.push({ timestamp, open, high, low, close, volume });
      currentPrice = close;
    }

    this.setMarketPrice(symbol, candles[candles.length - 1].close);
    return candles;
  }

  public async createOrder(orderRequest: {
    symbol: string;
    side: 'BUY' | 'SELL';
    type: 'MARKET' | 'LIMIT' | 'STOP_LOSS' | 'TAKE_PROFIT';
    amount: number;
    price?: number;
    stopPrice?: number;
  }): Promise<Order> {
    const orderId = `paper_order_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const currentPrice = this.marketPrices.get(orderRequest.symbol) ?? 100;

    let executionPrice = orderRequest.price ?? currentPrice;
    let isFilledImmediately = false;

    if (orderRequest.type === 'MARKET') {
      // Apply slippage
      const slippageOffset = executionPrice * this.slippageRate;
      executionPrice = orderRequest.side === 'BUY'
        ? executionPrice + slippageOffset
        : executionPrice - slippageOffset;
      isFilledImmediately = true;
    } else if (orderRequest.type === 'LIMIT') {
      // Limit order immediate fill check
      if (orderRequest.side === 'BUY' && orderRequest.price && currentPrice <= orderRequest.price) {
        executionPrice = orderRequest.price;
        isFilledImmediately = true;
      } else if (orderRequest.side === 'SELL' && orderRequest.price && currentPrice >= orderRequest.price) {
        executionPrice = orderRequest.price;
        isFilledImmediately = true;
      }
    }

    const cost = executionPrice * orderRequest.amount;
    const feeRate = isFilledImmediately ? this.takerFeeRate : this.makerFeeRate;
    const fee = cost * feeRate;

    const order: Order = {
      id: orderId,
      symbol: orderRequest.symbol,
      assetClass: this.assetClass,
      exchange: this.exchangeId,
      side: orderRequest.side,
      type: orderRequest.type,
      price: executionPrice,
      amount: orderRequest.amount,
      filled: isFilledImmediately ? orderRequest.amount : 0,
      remaining: isFilledImmediately ? 0 : orderRequest.amount,
      cost: isFilledImmediately ? cost : 0,
      status: isFilledImmediately ? 'FILLED' : 'OPEN',
      timestamp: Date.now(),
      fee: isFilledImmediately ? fee : 0,
      stopPrice: orderRequest.stopPrice
    };

    if (isFilledImmediately) {
      this.executeFill(order);
    } else {
      this.openOrders.set(orderId, order);
      eventBus.emit('order:placed', order);
    }

    return order;
  }

  public async cancelOrder(orderId: string, symbol: string): Promise<boolean> {
    const order = this.openOrders.get(orderId);
    if (!order) return false;
    order.status = 'CANCELLED';
    this.openOrders.delete(orderId);
    eventBus.emit('order:cancelled', order);
    return true;
  }

  public async fetchBalances(): Promise<Balance[]> {
    return Array.from(this.balances.values());
  }

  public async fetchPositions(): Promise<Position[]> {
    return Array.from(this.positions.values());
  }

  private executeFill(order: Order): void {
    const usd = this.balances.get('USD') ?? { currency: 'USD', free: 0, used: 0, total: 0 };
    const cost = (order.price ?? 0) * order.amount;

    if (order.side === 'BUY') {
      usd.free -= (cost + order.fee);
      usd.used += cost;
      usd.total = usd.free + usd.used;
      this.balances.set('USD', usd);

      const existing = this.positions.get(order.symbol);
      if (existing && existing.side === 'LONG') {
        const totalAmount = existing.amount + order.amount;
        const avgPrice = ((existing.entryPrice * existing.amount) + cost) / totalAmount;
        existing.entryPrice = avgPrice;
        existing.amount = totalAmount;
        existing.updatedAt = Date.now();
      } else {
        this.positions.set(order.symbol, {
          symbol: order.symbol,
          assetClass: this.assetClass,
          exchange: this.exchangeId,
          side: 'LONG',
          entryPrice: order.price ?? 0,
          currentPrice: order.price ?? 0,
          amount: order.amount,
          unrealizedPnl: 0,
          unrealizedPnlPercent: 0,
          realizedPnl: 0,
          updatedAt: Date.now()
        });
      }
    } else {
      // SELL
      const existing = this.positions.get(order.symbol);
      if (existing) {
        const pnl = ((order.price ?? 0) - existing.entryPrice) * order.amount - order.fee;
        usd.used -= (existing.entryPrice * order.amount);
        usd.free += (cost - order.fee);
        usd.total = usd.free + usd.used;
        this.balances.set('USD', usd);

        if (order.amount >= existing.amount) {
          this.positions.delete(order.symbol);
        } else {
          existing.amount -= order.amount;
        }
      }
    }

    eventBus.emit('order:filled', order);
  }

  private checkPendingOrders(symbol: string, currentPrice: number): void {
    for (const [id, order] of this.openOrders.entries()) {
      if (order.symbol !== symbol) continue;

      let triggered = false;
      if (order.type === 'LIMIT') {
        if (order.side === 'BUY' && order.price && currentPrice <= order.price) triggered = true;
        if (order.side === 'SELL' && order.price && currentPrice >= order.price) triggered = true;
      } else if (order.type === 'STOP_LOSS') {
        if (order.side === 'SELL' && order.stopPrice && currentPrice <= order.stopPrice) triggered = true;
      }

      if (triggered) {
        order.status = 'FILLED';
        order.filled = order.amount;
        order.remaining = 0;
        order.price = currentPrice;
        order.cost = currentPrice * order.amount;
        order.fee = order.cost * this.takerFeeRate;
        this.openOrders.delete(id);
        this.executeFill(order);
      }
    }
  }

  private updatePositionPrices(symbol: string, price: number): void {
    const pos = this.positions.get(symbol);
    if (!pos) return;

    pos.currentPrice = price;
    const diff = pos.side === 'LONG' ? price - pos.entryPrice : pos.entryPrice - price;
    pos.unrealizedPnl = diff * pos.amount;
    pos.unrealizedPnlPercent = (diff / pos.entryPrice) * 100;
  }
}
