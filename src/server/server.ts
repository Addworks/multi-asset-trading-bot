import express from 'express';
import cors from 'cors';
import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import path from 'path';
import fs from 'node:fs';
import { fileURLToPath } from 'url';
import { eventBus } from '../core/events.js';
import { PortfolioTracker } from '../core/portfolio.js';
import { RiskManager } from '../core/risk.js';
import { StrategyRegistry } from '../strategies/registry.js';
import { BacktestEngine } from '../backtest/engine.js';
import { PaperExchangeAdapter } from '../adapters/paper/index.js';
import { BaseExchangeAdapter } from '../adapters/base.js';
import { AssetClass, Candle, Signal, TimeFrame } from '../core/types.js';
import { TimeframeAggregator } from '../core/mtf.js';
import { Indicators } from '../indicators/index.js';
import { StorageAdapter } from '../core/storage.js';
import { AssetRegistry } from '../core/assets.js';
import {
  CustomPlaybookRuleset,
  DEFAULT_FOREX_STOCKS_PLAYBOOK_TEXT,
  DEFAULT_GOLD_PLAYBOOK_TEXT,
  PlaybookParser
} from '../strategies/playbook-parser.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface ServerContext {
  portfolio: PortfolioTracker;
  riskManager: RiskManager;
  paperAdapter?: PaperExchangeAdapter;
  adapters?: Map<AssetClass, BaseExchangeAdapter>;
  getMtfSnapshots?: () => any[];
  getCandles?: (symbol: string, assetClass: AssetClass, timeframe: TimeFrame, limit: number) => Promise<Candle[]>;
  applyCustomPlaybook?: (ruleset: CustomPlaybookRuleset | undefined, target?: 'ALL' | 'FOREX_STOCKS' | 'GOLD') => Promise<void> | void;
  serverless?: boolean;
}

export function createServer(context: ServerContext) {
  const app = express();
  const server = http.createServer(app);
  const wss = context.serverless ? null : new WebSocketServer({ server });

  app.use(cors());
  app.use(express.json());

  // Engine configuration state
  let autoExecuteSignals = true; // true = Autonomous, false = Copilot/Approval Mode
  let activeCustomPlaybook: CustomPlaybookRuleset | undefined;
  let activeCustomTarget: 'ALL' | 'FOREX_STOCKS' | 'GOLD' = 'ALL';
  const pendingSignals = new Map<string, Signal & { id: string; timestamp: number }>();

  // Serve static dashboard UI
  const candidates = [
    path.join(__dirname, 'static'),
    path.join(process.cwd(), 'dist', 'server', 'static'),
    path.join(process.cwd(), 'src', 'server', 'static')
  ];
  const staticPath = candidates.find(p => fs.existsSync(p)) ?? candidates[0];
  app.use(express.static(staticPath));

  app.get('/', (_req, res) => {
    const indexPath = path.join(staticPath, 'index.html');
    if (fs.existsSync(indexPath)) {
      res.sendFile(indexPath);
    } else {
      res.status(404).send('Dashboard UI not found');
    }
  });

  // --- REST API Endpoints ---

  // Health and System Overview
  app.get('/api/status', (req, res) => {
    const cb = context.riskManager.isCircuitBreakerActive();
    res.json({
      status: 'ONLINE',
      timestamp: Date.now(),
      autoExecuteSignals,
      circuitBreaker: cb,
      riskSettings: context.riskManager.getSettings(),
      availableStrategies: StrategyRegistry.getAvailableStrategies(),
      pendingSignalsCount: pendingSignals.size
    });
  });

  // Toggle Execution Mode: Autonomous vs Copilot (Manual Approval)
  app.post('/api/settings/mode', (req, res) => {
    const { autoExecute } = req.body;
    if (typeof autoExecute === 'boolean') {
      autoExecuteSignals = autoExecute;
      eventBus.emit('log', 'info', `Execution mode switched to: ${autoExecute ? 'AUTONOMOUS' : 'COPILOT (MANUAL APPROVAL)'}`);
      broadcast('MODE_CHANGED', { autoExecuteSignals });
      res.json({ success: true, autoExecuteSignals });
    } else {
      res.status(400).json({ error: 'Missing or invalid autoExecute boolean parameter' });
    }
  });

  // Portfolio & Positions
  app.get('/api/portfolio', (req, res) => {
    res.json(context.portfolio.getSummary());
  });

  // Multi-Timeframe Confluence Matrix Status (D1/H4/H1/M15/M5/M1)
  app.get('/api/mtf-status', (req, res) => {
    const snapshots = context.getMtfSnapshots ? context.getMtfSnapshots() : [];
    res.json(snapshots);
  });

  // Individual Instrument Candlestick Data + SuperTrend / MT5 MACD / TDI Overlays
  app.get('/api/candles', async (req, res) => {
    try {
      const symbol = String(req.query.symbol || 'BTC/USDT');
      const assetClass = (String(req.query.assetClass || 'CRYPTO').toUpperCase()) as AssetClass;
      const timeframeRaw = String(req.query.timeframe || '15m');
      const validTfs: TimeFrame[] = ['1m', '5m', '15m', '1h', '4h', '1d'];
      const timeframe: TimeFrame = validTfs.includes(timeframeRaw as TimeFrame) ? (timeframeRaw as TimeFrame) : '15m';
      const limit = Math.min(500, Math.max(30, parseInt(String(req.query.limit || '120'), 10) || 120));

      let candles: Candle[] = [];
      if (context.getCandles) {
        candles = await context.getCandles(symbol, assetClass, timeframe, limit);
      }

      if (!candles || candles.length === 0) {
        const adapter = context.adapters?.get(assetClass) ?? context.paperAdapter ?? new PaperExchangeAdapter('chart_sim', assetClass);
        candles = await adapter.fetchCandles(symbol, timeframe, limit);
      }

      const atrPeriod = Math.max(1, parseInt(String(req.query.supertrendAtr || '3'), 10));
      const multiplier = Math.max(0.1, parseFloat(String(req.query.supertrendMult || '1.0')));
      const anchorType = (['HL2', 'EMA', 'CLOSE'].includes(String(req.query.supertrendAnchor).toUpperCase())
        ? String(req.query.supertrendAnchor).toUpperCase()
        : 'HL2') as 'HL2' | 'EMA' | 'CLOSE';
      const emaPeriod = Math.max(1, parseInt(String(req.query.supertrendEma || '5'), 10));

      const closes = candles.map(c => c.close);
      const supertrend = Indicators.supertrend(candles, atrPeriod, multiplier, anchorType, emaPeriod);
      const macd = Indicators.macd(closes, 12, 26, 9, 'SMA');
      const tdi = Indicators.tdi(closes, 13, 2, 7, 34, 1.6185);

      const snapshots = context.getMtfSnapshots ? context.getMtfSnapshots() : [];
      const snap = snapshots.find((s: any) => s.symbol === symbol);

      res.json({
        symbol,
        assetClass,
        timeframe,
        m15HorizontalLine: snap?.m15HorizontalLine ?? null,
        candles,
        supertrend,
        macd,
        tdi
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Dynamic Asset Management Endpoints
  app.get('/api/assets', (_req, res) => {
    res.json({
      assets: AssetRegistry.getAssets(),
      enabledAssets: AssetRegistry.getEnabledAssets()
    });
  });

  app.post('/api/assets', (req, res) => {
    try {
      const { symbol, assetClass, basePrice = 100 } = req.body;
      if (!symbol || !assetClass) {
        return res.status(400).json({ error: 'symbol and assetClass are required.' });
      }

      const config = AssetRegistry.addAsset(symbol, assetClass, Number(basePrice));
      if (context.paperAdapter) {
        context.paperAdapter.setMarketPrice(config.symbol, config.basePrice);
      }

      broadcast('ASSET_ADDED', config);
      eventBus.emit('log', 'info', `Dynamically added asset ${config.symbol} (${config.assetClass}) @ $${config.basePrice}`);
      res.json({ success: true, asset: config, assets: AssetRegistry.getAssets() });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/assets/toggle', (req, res) => {
    try {
      const { symbol, enabled } = req.body;
      if (!symbol || typeof enabled !== 'boolean') {
        return res.status(400).json({ error: 'symbol and enabled (boolean) are required.' });
      }

      const config = AssetRegistry.toggleAsset(symbol, enabled);
      if (!config) {
        return res.status(404).json({ error: 'Asset not found.' });
      }

      broadcast('ASSET_TOGGLED', config);
      res.json({ success: true, asset: config, assets: AssetRegistry.getAssets() });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.delete('/api/assets/:symbol', (req, res) => {
    try {
      const { symbol } = req.params;
      const success = AssetRegistry.removeAsset(symbol);
      if (!success) {
        return res.status(404).json({ error: 'Asset not found.' });
      }

      broadcast('ASSET_REMOVED', { symbol });
      res.json({ success: true, symbol, assets: AssetRegistry.getAssets() });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Trade History (Merged Portfolio Realized + Persistent Log)
  app.get('/api/trades', async (req, res) => {
    const portfolioTrades = context.portfolio.getTradeHistory();
    const storedTrades = await StorageAdapter.getTrades();
    
    // Combine and deduplicate
    const combined = [...portfolioTrades];
    for (const st of storedTrades) {
      if (!combined.some(t => Math.abs(t.timestamp - st.timestamp) < 500 && t.symbol === st.symbol)) {
        combined.push(st as any);
      }
    }
    combined.sort((a, b) => b.timestamp - a.timestamp);
    res.json(combined);
  });

  // Circuit Breaker Control
  app.post('/api/circuit-breaker/reset', (req, res) => {
    context.riskManager.resetCircuitBreaker();
    res.json({ success: true, message: 'Circuit breaker reset successfully' });
  });

  app.post('/api/circuit-breaker/trip', (req, res) => {
    const reason = req.body.reason || 'Manual emergency stop triggered via Dashboard';
    context.riskManager.tripCircuitBreaker(reason);
    res.json({ success: true, message: 'Emergency stop activated' });
  });

  // List Pending Signals (Awaiting User Selection / Approval)
  app.get('/api/signals/pending', (req, res) => {
    res.json(Array.from(pendingSignals.values()));
  });

  // Approve and Execute a Specific Pending Signal
  app.post('/api/signals/approve', async (req, res) => {
    const { signalId } = req.body;
    const signalItem = pendingSignals.get(signalId);
    if (!signalItem) {
      return res.status(404).json({ error: `Signal ${signalId} not found or expired` });
    }

    try {
      const adapter = context.adapters?.get(signalItem.assetClass) ?? context.paperAdapter;
      const ticker = adapter ? await adapter.fetchTicker(signalItem.symbol) : { last: signalItem.targetPrice ?? 100 };
      const currentPrice = ticker.last;

      const riskCheck = context.riskManager.validateSignal(signalItem, context.portfolio.getPositions(), currentPrice);
      if (!riskCheck.allowed) {
        return res.status(400).json({ error: `Risk check rejected: ${riskCheck.reason}` });
      }

      const amount = riskCheck.adjustedAmount || 1;
      const pos = context.portfolio.openPosition(
        signalItem.symbol,
        signalItem.assetClass,
        'manual_approval',
        signalItem.action === 'BUY' ? 'LONG' : 'SHORT',
        amount,
        currentPrice,
        riskCheck.stopLoss,
        riskCheck.takeProfit
      );

      pendingSignals.delete(signalId);
      broadcast('SIGNAL_APPROVED', { signalId, position: pos });
      res.json({ success: true, message: 'Trade executed successfully', position: pos });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Dismiss a Pending Signal
  app.post('/api/signals/dismiss', (req, res) => {
    const { signalId } = req.body;
    pendingSignals.delete(signalId);
    broadcast('SIGNAL_DISMISSED', { signalId });
    res.json({ success: true });
  });

  // Place Specific Manual Trade (Order Ticket)
  app.post('/api/orders', async (req, res) => {
    try {
      const {
        symbol,
        assetClass = 'CRYPTO' as AssetClass,
        side, // 'BUY' or 'SELL'
        type = 'MARKET',
        amount,
        price,
        stopLoss,
        takeProfit
      } = req.body;

      if (!symbol || !side || !amount) {
        return res.status(400).json({ error: 'symbol, side (BUY/SELL), and amount are required.' });
      }

      const adapter = context.adapters?.get(assetClass) ?? context.paperAdapter;
      const ticker = adapter ? await adapter.fetchTicker(symbol) : { last: price || 100 };
      const marketPrice = ticker.last || price || 100;
      const executionPrice = type === 'LIMIT' && price ? price : marketPrice;

      // Risk Manager pre-flight validation
      const preFlight = context.riskManager.validateOrder({ amount, price: executionPrice }, marketPrice);
      if (!preFlight.valid) {
        return res.status(400).json({ error: `Risk rejection: ${preFlight.reason}` });
      }

      // Check balance
      const requiredCost = executionPrice * amount;
      const freeBal = context.portfolio.getBalance('USD').free;
      if (side === 'BUY' && requiredCost > freeBal) {
        return res.status(400).json({ error: `Insufficient USD balance. Required: $${requiredCost.toFixed(2)}, Available: $${freeBal.toFixed(2)}` });
      }

      // Execute order & open position
      const position = context.portfolio.openPosition(
        symbol,
        assetClass,
        adapter?.exchangeId || 'manual',
        side === 'BUY' ? 'LONG' : 'SHORT',
        amount,
        executionPrice,
        stopLoss,
        takeProfit
      );

      eventBus.emit('log', 'info', `User manual trade executed: ${side} ${amount} ${symbol} @ $${executionPrice}`);
      res.json({ success: true, position });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Custom Configurable Strategy Playbook Endpoints
  app.get('/api/strategies/custom', async (_req, res) => {
    const list = await StorageAdapter.listPlaybooks();
    const activeRecord = await StorageAdapter.getActivePlaybook();
    res.json({
      active: Boolean(activeCustomPlaybook),
      target: activeCustomTarget,
      ruleset: activeCustomPlaybook ?? null,
      summary: activeCustomPlaybook ? PlaybookParser.summarize(activeCustomPlaybook) : null,
      savedPlaybooks: list,
      activePlaybookId: activeRecord?.id ?? null,
      templates: {
        forexStocks: DEFAULT_FOREX_STOCKS_PLAYBOOK_TEXT,
        gold: DEFAULT_GOLD_PLAYBOOK_TEXT
      }
    });
  });

  app.post('/api/strategies/custom', async (req, res) => {
    try {
      const { rawText, name = 'Client Custom Playbook', target = 'ALL', id } = req.body;
      if (!rawText || typeof rawText !== 'string' || !rawText.trim()) {
        return res.status(400).json({ error: 'rawText containing strategy rules is required.' });
      }

      const ruleset = PlaybookParser.parse(rawText, name);
      const summary = PlaybookParser.summarize(ruleset);
      activeCustomPlaybook = ruleset;
      activeCustomTarget = target;

      const savedRecord = await StorageAdapter.savePlaybook(name, rawText, target, id);

      if (context.applyCustomPlaybook) {
        await context.applyCustomPlaybook(ruleset, target);
      }

      broadcast('PLAYBOOK_UPDATED', { active: true, target, name: ruleset.name, summary, id: savedRecord.id });
      eventBus.emit('log', 'info', `Applied custom MTF playbook "${ruleset.name}" (target: ${target})`);
      res.json({ success: true, active: true, target, ruleset, summary, savedRecord });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/strategies/custom/activate', async (req, res) => {
    try {
      const { id } = req.body;
      if (!id) return res.status(400).json({ error: 'Playbook id is required' });

      const record = await StorageAdapter.activatePlaybook(id);
      if (!record) return res.status(404).json({ error: 'Playbook not found' });

      const ruleset = PlaybookParser.parse(record.rawText, record.name);
      const summary = PlaybookParser.summarize(ruleset);
      activeCustomPlaybook = ruleset;
      activeCustomTarget = record.target;

      if (context.applyCustomPlaybook) {
        await context.applyCustomPlaybook(ruleset, record.target);
      }

      broadcast('PLAYBOOK_UPDATED', { active: true, target: record.target, name: record.name, summary, id: record.id });
      res.json({ success: true, active: true, target: record.target, ruleset, summary, record });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.delete('/api/strategies/custom/:id', async (req, res) => {
    try {
      const { id } = req.params;
      const success = await StorageAdapter.deletePlaybook(id);
      if (!success) return res.status(404).json({ error: 'Playbook not found' });

      if (activeCustomPlaybook && StorageAdapter.getActivePlaybook() === null) {
        activeCustomPlaybook = undefined;
        activeCustomTarget = 'ALL';
        if (context.applyCustomPlaybook) {
          await context.applyCustomPlaybook(undefined, 'ALL');
        }
        broadcast('PLAYBOOK_UPDATED', { active: false });
      }

      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/strategies/custom/reset', async (_req, res) => {
    activeCustomPlaybook = undefined;
    activeCustomTarget = 'ALL';
    await StorageAdapter.clearActivePlaybook();
    if (context.applyCustomPlaybook) {
      await context.applyCustomPlaybook(undefined, 'ALL');
    }
    broadcast('PLAYBOOK_UPDATED', { active: false });
    res.json({ success: true, active: false, message: 'Reverted to default Gold / Forex & Stocks profiles.' });
  });

  // Execute Backtest on Demand
  app.post('/api/backtest', async (req, res) => {
    try {
      const {
        strategyId = 'momentum-rsi',
        symbol = 'BTC/USDT',
        assetClass = 'CRYPTO' as AssetClass,
        timeframe = '1h' as TimeFrame,
        bars = 300,
        initialBalance = 10000,
        strategyParams = {},
        customRulesText
      } = req.body;

      const mergedParams: Record<string, any> = { ...strategyParams };
      if (customRulesText && typeof customRulesText === 'string' && customRulesText.trim()) {
        mergedParams.customRuleset = PlaybookParser.parse(customRulesText, 'Backtest Custom Playbook');
        mergedParams.profile = 'CUSTOM';
      } else if (strategyId === 'mtf-custom' && activeCustomPlaybook) {
        mergedParams.customRuleset = activeCustomPlaybook;
        mergedParams.profile = 'CUSTOM';
      }

      const strategy = StrategyRegistry.create(strategyId, [symbol], assetClass, mergedParams);
      const engine = new BacktestEngine(strategy, {
        symbol,
        assetClass,
        timeframe,
        initialBalance
      });

      const adapter = context.paperAdapter ?? new PaperExchangeAdapter('sim', assetClass);
      const candles = await adapter.fetchCandles(symbol, timeframe, bars);

      let mtfSeed = undefined;
      if (strategyId.startsWith('mtf-') && candles.length > 0) {
        mtfSeed = await TimeframeAggregator.seedFromAdapter(
          (tf, limit) => adapter.fetchCandles(symbol, tf, limit),
          candles[0].timestamp
        );
      }

      const result = await engine.run(candles, mtfSeed);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Close Position Manually
  app.post('/api/positions/close', (req, res) => {
    const { symbol } = req.body;
    const pos = context.portfolio.getPosition(symbol);
    if (!pos) {
      return res.status(404).json({ error: `No active position for ${symbol}` });
    }

    const currentPrice = pos.currentPrice || pos.entryPrice;
    const result = context.portfolio.closePosition(symbol, currentPrice, 0, 'Manual user close from dashboard');
    res.json({ success: true, result });
  });

  // --- WebSocket Streaming ---
  const activeSockets = new Set<WebSocket>();

  if (wss) {
    wss.on('connection', (ws) => {
      activeSockets.add(ws);

      // Send initial snapshot
      ws.send(JSON.stringify({
        type: 'SNAPSHOT',
        autoExecuteSignals,
        portfolio: context.portfolio.getSummary(),
        circuitBreaker: context.riskManager.isCircuitBreakerActive(),
        pendingSignals: Array.from(pendingSignals.values())
      }));

      ws.on('message', (data) => {
        try {
          const parsed = JSON.parse(data.toString());
          if (parsed.type === 'PING') {
            ws.send(JSON.stringify({ type: 'PONG', timestamp: Date.now() }));
          }
        } catch (_) {}
      });

      ws.on('close', () => {
        activeSockets.delete(ws);
      });
    });
  }

  const broadcast = (type: string, data: any) => {
    const payload = JSON.stringify({ type, data, timestamp: Date.now() });
    for (const ws of activeSockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  };

  // Signal Router: Store in pending list if copilot mode, or forward for auto-execution
  eventBus.on('signal', (sig) => {
    const signalId = `sig_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const signalItem = { ...sig, id: signalId, timestamp: Date.now() };

    if (!autoExecuteSignals) {
      pendingSignals.set(signalId, signalItem);
      // Auto-expire signals after 5 minutes
      setTimeout(() => pendingSignals.delete(signalId), 5 * 60 * 1000);
      broadcast('SIGNAL_PENDING', signalItem);
    } else {
      broadcast('SIGNAL', sig);
    }
  });

  // Forward event bus messages to all connected WebSockets
  eventBus.on('mtf:snapshot', (snap) => broadcast('MTF_SNAPSHOT', snap));
  eventBus.on('position:opened', (pos) => broadcast('POSITION_OPENED', pos));
  eventBus.on('position:updated', (pos) => broadcast('POSITION_UPDATED', pos));
  eventBus.on('position:closed', (pos, pnl) => {
    StorageAdapter.saveTrade({
      symbol: pos.symbol,
      assetClass: pos.assetClass,
      side: pos.side === 'LONG' ? 'BUY' : 'SELL',
      price: pos.currentPrice || pos.entryPrice,
      amount: pos.amount,
      cost: pos.entryPrice * pos.amount,
      fee: 0,
      pnl,
      reason: 'Closed position',
      timestamp: Date.now()
    });
    broadcast('POSITION_CLOSED', { pos, pnl });
  });
  eventBus.on('order:filled', (order) => broadcast('ORDER_FILLED', order));
  eventBus.on('trade:executed', (trade) => broadcast('TRADE_EXECUTED', trade));
  eventBus.on('risk:breach', (rule, details) => broadcast('RISK_BREACH', { rule, details }));
  eventBus.on('risk:circuit_breaker', (active, reason) => broadcast('CIRCUIT_BREAKER_CHANGE', { active, reason }));

  return { app, server, getAutoExecute: () => autoExecuteSignals };
}
