import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from '../src/server/server.js';
import { PortfolioTracker } from '../src/core/portfolio.js';
import { RiskManager } from '../src/core/risk.js';
import { PaperExchangeAdapter } from '../src/adapters/paper/index.js';

function invokeApp(app: any, url: string): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const req: any = new EventEmitter();
    req.method = 'GET';
    req.url = url;
    req.originalUrl = url;
    req.headers = {};
    req.connection = {};

    const chunks: Buffer[] = [];
    const headers: Record<string, any> = {};
    let statusCode = 200;

    const res: any = new EventEmitter();
    res.statusCode = 200;
    res.setHeader = (k: string, v: any) => { headers[k.toLowerCase()] = v; };
    res.getHeader = (k: string) => headers[k.toLowerCase()];
    res.removeHeader = (k: string) => { delete headers[k.toLowerCase()]; };
    res.writeHead = (code: number) => { statusCode = code; res.statusCode = code; return res; };
    res.write = (chunk: any) => { chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))); return true; };
    res.end = (chunk?: any) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      const text = Buffer.concat(chunks).toString('utf8');
      try {
        resolve({ status: res.statusCode || statusCode, body: JSON.parse(text) });
      } catch {
        resolve({ status: res.statusCode || statusCode, body: text });
      }
    };

    app(req, res, (err: any) => {
      if (err) reject(err);
      else reject(new Error(`Unhandled route: ${url}`));
    });
  });
}

describe('Instrument Candlestick API (/api/candles)', () => {
  it('returns OHLC candles with SuperTrend, MT5 MACD, and TDI overlays', async () => {
    const portfolio = new PortfolioTracker(100000, 'USD');
    const riskManager = new RiskManager({}, 100000);
    const paperAdapter = new PaperExchangeAdapter('test_chart', 'CRYPTO', 100000);
    await paperAdapter.initialize();

    const { app } = createServer({
      portfolio,
      riskManager,
      paperAdapter,
      serverless: true
    });

    const result = await invokeApp(app, '/api/candles?symbol=BTC%2FUSDT&assetClass=CRYPTO&timeframe=15m&limit=80');
    assert.equal(result.status, 200);

    const data = result.body;
    assert.equal(data.symbol, 'BTC/USDT');
    assert.equal(data.timeframe, '15m');
    assert.ok(Array.isArray(data.candles) && data.candles.length >= 80);
    assert.equal(data.supertrend.value.length, data.candles.length);
    assert.equal(data.macd.macdLine.length, data.candles.length);
    assert.equal(data.tdi.priceLine.length, data.candles.length);
    assert.equal(data.tdi.marketBaseLine.length, data.candles.length);
  });
});
