import { PortfolioTracker } from '../src/core/portfolio.js';
import { RiskManager } from '../src/core/risk.js';
import { PaperExchangeAdapter } from '../src/adapters/paper/index.js';
import { MtfCandleMap, TimeframeAggregator } from '../src/core/mtf.js';
import { MtfTdiSuperTrendStrategy } from '../src/strategies/mtf-tdi-supertrend.js';
import { CustomPlaybookRuleset } from '../src/strategies/playbook-parser.js';
import { createServer } from '../src/server/server.js';
import { AssetClass, TimeFrame } from '../src/core/types.js';

const startingCash = 25000;
const portfolio = new PortfolioTracker(startingCash, 'USD');
const riskManager = new RiskManager({
  maxPositionSizeUsd: 15000,
  maxDrawdownPercent: 8.0,
  riskPerTradePercent: 1.5,
  dailyLossLimitUsd: 1500
}, startingCash);

const paperAdapter = new PaperExchangeAdapter('vercel_paper', 'CRYPTO', startingCash);
const goldMtf = new MtfTdiSuperTrendStrategy(['XAU/USD'], 'FOREX', { profile: 'GOLD' });
const cryptoMtf = new MtfTdiSuperTrendStrategy(['BTC/USDT', 'ETH/USDT'], 'CRYPTO');
const equityMtf = new MtfTdiSuperTrendStrategy(['AAPL', 'TSLA'], 'EQUITY');
const forexMtf = new MtfTdiSuperTrendStrategy(
  ['EUR/USD', 'GBP/USD', 'USD/JPY', 'USD/CHF', 'USD/CAD', 'AUD/USD', 'NZD/USD'],
  'FOREX'
);
const mtfHistories = new Map<string, MtfCandleMap>();

const watchlist: Array<{ sym: string; asset: AssetClass; price: number; strat: MtfTdiSuperTrendStrategy }> = [
  { sym: 'XAU/USD', asset: 'FOREX', price: 2650, strat: goldMtf },
  { sym: 'BTC/USDT', asset: 'CRYPTO', price: 65000, strat: cryptoMtf },
  { sym: 'ETH/USDT', asset: 'CRYPTO', price: 3400, strat: cryptoMtf },
  { sym: 'AAPL', asset: 'EQUITY', price: 185, strat: equityMtf },
  { sym: 'TSLA', asset: 'EQUITY', price: 220, strat: equityMtf },
  { sym: 'EUR/USD', asset: 'FOREX', price: 1.085, strat: forexMtf },
  { sym: 'GBP/USD', asset: 'FOREX', price: 1.265, strat: forexMtf },
  { sym: 'USD/JPY', asset: 'FOREX', price: 152.5, strat: forexMtf },
  { sym: 'USD/CHF', asset: 'FOREX', price: 0.882, strat: forexMtf },
  { sym: 'USD/CAD', asset: 'FOREX', price: 1.395, strat: forexMtf },
  { sym: 'AUD/USD', asset: 'FOREX', price: 0.652, strat: forexMtf },
  { sym: 'NZD/USD', asset: 'FOREX', price: 0.591, strat: forexMtf }
];

let warmedUp = false;
async function ensureWarmup() {
  if (warmedUp) return;
  warmedUp = true;

  await paperAdapter.initialize();
  for (const item of watchlist) {
    paperAdapter.setMarketPrice(item.sym, item.price);
    const mtfMap = await TimeframeAggregator.seedFromAdapter(
      (tf, limit) => paperAdapter.fetchCandles(item.sym, tf, limit)
    );
    mtfHistories.set(item.sym, mtfMap);
    const latestM1 = mtfMap['1m']?.[mtfMap['1m'].length - 1];
    if (latestM1) {
      await item.strat.onMultiTimeframeCandle(item.sym, latestM1, mtfMap);
    }
  }
}

const getMtfSnapshots = () => [
  ...goldMtf.getLatestSnapshots(),
  ...cryptoMtf.getLatestSnapshots(),
  ...equityMtf.getLatestSnapshots(),
  ...forexMtf.getLatestSnapshots()
];

const getCandles = async (symbol: string, _assetClass: AssetClass, timeframe: TimeFrame, limit: number) => {
  const mtfMap = mtfHistories.get(symbol);
  const list = mtfMap?.[timeframe];
  if (list && list.length > 0) {
    return list.slice(-limit);
  }
  return paperAdapter.fetchCandles(symbol, timeframe, limit);
};

const applyCustomPlaybook = async (ruleset: CustomPlaybookRuleset | undefined, target: 'ALL' | 'FOREX_STOCKS' | 'GOLD' = 'ALL') => {
  if (target === 'ALL' || target === 'GOLD') {
    goldMtf.setRuleset(ruleset);
    cryptoMtf.setRuleset(ruleset);
  }
  if (target === 'ALL' || target === 'FOREX_STOCKS') {
    forexMtf.setRuleset(ruleset);
    equityMtf.setRuleset(ruleset);
  }
  for (const item of watchlist) {
    const mtfMap = mtfHistories.get(item.sym);
    const latestM1 = mtfMap?.['1m']?.[mtfMap['1m'].length - 1];
    if (mtfMap && latestM1) {
      await item.strat.onMultiTimeframeCandle(item.sym, latestM1, mtfMap);
    }
  }
};

const { app } = createServer({
  portfolio,
  riskManager,
  paperAdapter,
  getMtfSnapshots,
  getCandles,
  applyCustomPlaybook,
  serverless: true
});

// Ensure MTF matrix and prices are warmed up on cold start
export default async function handler(req: any, res: any) {
  await ensureWarmup();
  return app(req, res);
}
