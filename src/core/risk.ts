import { Order, Position, RiskSettings, Signal } from './types.js';
import { eventBus } from './events.js';

export class RiskManager {
  private settings: RiskSettings;
  private peakEquity: number = 0;
  private currentEquity: number = 0;
  private dailyStartEquity: number = 0;
  private circuitBreakerTripped: boolean = false;
  private circuitBreakerReason: string = '';

  constructor(settings: Partial<RiskSettings> = {}, initialEquity: number = 10000) {
    this.settings = {
      maxPositionSizeUsd: settings.maxPositionSizeUsd ?? 2500,
      maxDrawdownPercent: settings.maxDrawdownPercent ?? 10.0,
      defaultStopLossPercent: settings.defaultStopLossPercent ?? 2.5,
      defaultTakeProfitPercent: settings.defaultTakeProfitPercent ?? 5.0,
      maxOpenPositions: settings.maxOpenPositions,
      riskPerTradePercent: settings.riskPerTradePercent ?? 1.5,
      dailyLossLimitUsd: settings.dailyLossLimitUsd ?? 500,
      slippageTolerancePercent: settings.slippageTolerancePercent ?? 0.5,
      maxCurrencyCorrelationCount: settings.maxCurrencyCorrelationCount ?? 2,
    };

    this.peakEquity = initialEquity;
    this.currentEquity = initialEquity;
    this.dailyStartEquity = initialEquity;
  }

  public getSettings(): RiskSettings {
    return { ...this.settings };
  }

  public updateSettings(newSettings: Partial<RiskSettings>): void {
    this.settings = { ...this.settings, ...newSettings };
  }

  public updateEquity(equity: number): void {
    this.currentEquity = equity;
    if (equity > this.peakEquity) {
      this.peakEquity = equity;
    }

    // Check Max Drawdown
    const drawdownPct = ((this.peakEquity - equity) / this.peakEquity) * 100;
    if (drawdownPct >= this.settings.maxDrawdownPercent && !this.circuitBreakerTripped) {
      this.tripCircuitBreaker(
        `Max drawdown limit exceeded: ${drawdownPct.toFixed(2)}% (limit: ${this.settings.maxDrawdownPercent}%)`
      );
    }

    // Check Daily Loss Limit
    const dailyLoss = this.dailyStartEquity - equity;
    if (dailyLoss >= this.settings.dailyLossLimitUsd && !this.circuitBreakerTripped) {
      this.tripCircuitBreaker(
        `Daily loss limit breached: -$${dailyLoss.toFixed(2)} (limit: -$${this.settings.dailyLossLimitUsd})`
      );
    }
  }

  public resetDailyEquity(newDailyEquity: number): void {
    this.dailyStartEquity = newDailyEquity;
    if (this.circuitBreakerTripped && this.circuitBreakerReason.includes('Daily loss limit')) {
      this.circuitBreakerTripped = false;
      this.circuitBreakerReason = '';
      eventBus.emit('risk:circuit_breaker', false, 'Daily reset triggered');
    }
  }

  public isCircuitBreakerActive(): { tripped: boolean; reason: string } {
    return {
      tripped: this.circuitBreakerTripped,
      reason: this.circuitBreakerReason
    };
  }

  public tripCircuitBreaker(reason: string): void {
    this.circuitBreakerTripped = true;
    this.circuitBreakerReason = reason;
    eventBus.emit('risk:breach', 'CIRCUIT_BREAKER', reason);
    eventBus.emit('risk:circuit_breaker', true, reason);
  }

  public resetCircuitBreaker(): void {
    this.circuitBreakerTripped = false;
    this.circuitBreakerReason = '';
    eventBus.emit('risk:circuit_breaker', false, 'Manual reset');
  }

  /**
   * Evaluates if a new trading signal is permissible under current risk guardrails.
   */
  public validateSignal(
    signal: Signal,
    currentPositions: Position[],
    estimatedPrice: number
  ): { allowed: boolean; reason?: string; adjustedAmount?: number; stopLoss?: number; takeProfit?: number } {
    if (this.circuitBreakerTripped) {
      return { allowed: false, reason: `Circuit breaker active: ${this.circuitBreakerReason}` };
    }

    if (signal.action === 'HOLD') {
      return { allowed: false, reason: 'Signal is HOLD' };
    }

    // Position count check for new positions (if maxOpenPositions is specified)
    const existingPosition = currentPositions.find(p => p.symbol === signal.symbol);
    if (!existingPosition && this.settings.maxOpenPositions !== undefined && currentPositions.length >= this.settings.maxOpenPositions && (signal.action === 'BUY' || signal.action === 'SELL')) {
      return {
        allowed: false,
        reason: `Max open positions limit reached (${currentPositions.length}/${this.settings.maxOpenPositions})`
      };
    }

    // Currency Correlation Guardrail check (Prevent currency pair overexposure)
    if (!existingPosition && signal.assetClass === 'FOREX' && (signal.action === 'BUY' || signal.action === 'SELL')) {
      const parts = signal.symbol.split('/');
      if (parts.length === 2) {
        const [baseCurrency, quoteCurrency] = parts;
        const baseCount = currentPositions.filter(p => p.assetClass === 'FOREX' && (p.symbol.startsWith(baseCurrency) || p.symbol.endsWith(baseCurrency))).length;
        const quoteCount = currentPositions.filter(p => p.assetClass === 'FOREX' && (p.symbol.startsWith(quoteCurrency) || p.symbol.endsWith(quoteCurrency))).length;

        const maxAllowed = this.settings.maxCurrencyCorrelationCount ?? 2;
        if (baseCount >= maxAllowed || quoteCount >= maxAllowed) {
          return {
            allowed: false,
            reason: `Currency correlation limit reached for ${baseCurrency}/${quoteCurrency} (Max ${maxAllowed} correlated positions)`
          };
        }
      }
    }

    // Calculate maximum allowable position size in USD
    const riskDollarAmount = this.currentEquity * (this.settings.riskPerTradePercent / 100);
    const stopLossDistancePct = signal.stopLoss 
      ? Math.abs(estimatedPrice - signal.stopLoss) / estimatedPrice
      : (this.settings.defaultStopLossPercent / 100);

    let calculatedSizeUsd = riskDollarAmount / (stopLossDistancePct || 0.02);
    calculatedSizeUsd = Math.min(calculatedSizeUsd, this.settings.maxPositionSizeUsd);
    
    // Ensure position size does not exceed total equity
    calculatedSizeUsd = Math.min(calculatedSizeUsd, this.currentEquity * 0.95);

    const calculatedAmount = calculatedSizeUsd / estimatedPrice;

    // Calculate default stops if not specified by strategy
    const stopLoss = signal.stopLoss ?? (
      signal.action === 'BUY'
        ? estimatedPrice * (1 - this.settings.defaultStopLossPercent / 100)
        : estimatedPrice * (1 + this.settings.defaultStopLossPercent / 100)
    );

    const takeProfit = signal.takeProfit ?? (
      signal.action === 'BUY'
        ? estimatedPrice * (1 + this.settings.defaultTakeProfitPercent / 100)
        : estimatedPrice * (1 - this.settings.defaultTakeProfitPercent / 100)
    );

    return {
      allowed: true,
      adjustedAmount: calculatedAmount,
      stopLoss,
      takeProfit
    };
  }

  /**
   * Validates pre-flight order specifications against slippage and bounds
   */
  public validateOrder(order: Partial<Order>, currentMarketPrice: number): { valid: boolean; reason?: string } {
    if (this.circuitBreakerTripped) {
      return { valid: false, reason: 'Circuit breaker tripped' };
    }

    if (!order.amount || order.amount <= 0) {
      return { valid: false, reason: 'Order amount must be greater than 0' };
    }

    if (order.price) {
      const slippage = Math.abs(order.price - currentMarketPrice) / currentMarketPrice * 100;
      if (slippage > this.settings.slippageTolerancePercent) {
        return {
          valid: false,
          reason: `Price slippage (${slippage.toFixed(2)}%) exceeds tolerance (${this.settings.slippageTolerancePercent}%)`
        };
      }
    }

    return { valid: true };
  }
}
