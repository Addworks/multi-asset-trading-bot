import { BacktestResult, TradeRecord } from '../core/types.js';

export class BacktestMetrics {
  public static calculate(
    symbol: string,
    assetClass: any,
    initialBalance: number,
    finalBalance: number,
    trades: TradeRecord[],
    equityCurve: Array<{ timestamp: number; equity: number }>
  ): BacktestResult {
    const totalTrades = trades.length;
    const closedTradesWithPnl = trades.filter(t => t.pnl !== undefined);
    const winningTrades = closedTradesWithPnl.filter(t => (t.pnl ?? 0) > 0);
    const losingTrades = closedTradesWithPnl.filter(t => (t.pnl ?? 0) <= 0);

    const grossProfit = winningTrades.reduce((sum, t) => sum + (t.pnl ?? 0), 0);
    const grossLoss = Math.abs(losingTrades.reduce((sum, t) => sum + (t.pnl ?? 0), 0));

    const netProfit = finalBalance - initialBalance;
    const returnPercent = (netProfit / initialBalance) * 100;
    const winRate = closedTradesWithPnl.length > 0
      ? (winningTrades.length / closedTradesWithPnl.length) * 100
      : 0;
    const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : (grossProfit > 0 ? 999 : 0);

    // Max Drawdown Calculation
    let peak = initialBalance;
    let maxDrawdown = 0;
    let maxDrawdownPercent = 0;

    for (const point of equityCurve) {
      if (point.equity > peak) {
        peak = point.equity;
      }
      const dd = peak - point.equity;
      const ddPct = peak > 0 ? (dd / peak) * 100 : 0;
      if (dd > maxDrawdown) maxDrawdown = dd;
      if (ddPct > maxDrawdownPercent) maxDrawdownPercent = ddPct;
    }

    // Sharpe and Sortino ratios based on periodic returns
    const returns: number[] = [];
    for (let i = 1; i < equityCurve.length; i++) {
      const prev = equityCurve[i - 1].equity;
      const curr = equityCurve[i].equity;
      returns.push(prev > 0 ? (curr - prev) / prev : 0);
    }

    const meanReturn = returns.length > 0 ? returns.reduce((a, b) => a + b, 0) / returns.length : 0;
    const variance = returns.length > 0
      ? returns.reduce((sum, r) => sum + Math.pow(r - meanReturn, 2), 0) / returns.length
      : 0;
    const stdDev = Math.sqrt(variance);

    // Downside deviation for Sortino
    const downsideReturns = returns.filter(r => r < 0);
    const downsideVariance = downsideReturns.length > 0
      ? downsideReturns.reduce((sum, r) => sum + Math.pow(r, 2), 0) / downsideReturns.length
      : 0;
    const downsideStdDev = Math.sqrt(downsideVariance);

    // Annualized factors assuming daily / hourly periods
    const periodsPerYear = 365 * 24; // e.g. hourly standard
    const annualFactor = Math.sqrt(periodsPerYear);
    const sharpeRatio = stdDev > 0 ? (meanReturn / stdDev) * annualFactor : 0;
    const sortinoRatio = downsideStdDev > 0 ? (meanReturn / downsideStdDev) * annualFactor : 0;

    return {
      symbol,
      assetClass,
      initialBalance,
      finalBalance,
      netProfit,
      returnPercent,
      totalTrades,
      winningTrades: winningTrades.length,
      losingTrades: losingTrades.length,
      winRate,
      profitFactor,
      maxDrawdown,
      maxDrawdownPercent,
      sharpeRatio: Number(sharpeRatio.toFixed(2)),
      sortinoRatio: Number(sortinoRatio.toFixed(2)),
      equityCurve,
      trades
    };
  }
}
