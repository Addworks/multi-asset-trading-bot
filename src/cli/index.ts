#!/usr/bin/env node
import { Command } from 'commander';
import chalk from 'chalk';
import Table from 'cli-table3';
import { StrategyRegistry } from '../strategies/registry.js';
import { BacktestEngine } from '../backtest/engine.js';
import { PaperExchangeAdapter } from '../adapters/paper/index.js';
import { CryptoCcxtAdapter } from '../adapters/crypto/index.js';
import { AlpacaEquitiesAdapter } from '../adapters/equities/index.js';
import { ForexOandaAdapter } from '../adapters/forex/index.js';
import { PortfolioTracker } from '../core/portfolio.js';
import { RiskManager } from '../core/risk.js';
import { eventBus } from '../core/events.js';
import { createServer } from '../server/server.js';
import { botConfig } from '../config/index.js';
import { AssetClass, Candle, TimeFrame } from '../core/types.js';
import { MtfCandleMap, TimeframeAggregator } from '../core/mtf.js';
import { MtfTdiSuperTrendStrategy } from '../strategies/mtf-tdi-supertrend.js';
import { CustomPlaybookRuleset } from '../strategies/playbook-parser.js';

const program = new Command();

program
  .name('apex-trade')
  .description('Multi-Asset Algorithmic Trading Platform (Crypto, Equities, Forex)')
  .version('1.0.0');

// 1. BACKTEST COMMAND
program
  .command('backtest')
  .description('Run a backtest on historical candles')
  .option('-s, --symbol <symbol>', 'Trading pair/ticker', 'BTC/USDT')
  .option('-a, --asset <asset>', 'Asset class (CRYPTO, EQUITY, FOREX)', 'CRYPTO')
  .option('--strategy <name>', 'Strategy id (momentum-rsi, trend-ema, mean-reversion, mtf-scalping)', 'momentum-rsi')
  .option('-t, --timeframe <tf>', 'Candle timeframe (1m, 5m, 15m, 1h, 1d)', '1h')
  .option('-b, --bars <number>', 'Number of historical bars', '300')
  .option('--balance <amount>', 'Initial USD balance', '10000')
  .action(async (options) => {
    const symbol = options.symbol;
    const assetClass = options.asset.toUpperCase() as AssetClass;
    const timeframe = options.timeframe as TimeFrame;
    const bars = parseInt(options.bars, 10);
    const balance = parseFloat(options.balance);

    console.log(chalk.bold.blue('\n========================================================'));
    console.log(chalk.bold.cyan(`  APEXTRADE MULTI-ASSET BACKTESTING ENGINE`));
    console.log(chalk.bold.blue('========================================================'));
    console.log(`Symbol:      ${chalk.yellow(symbol)}`);
    console.log(`Asset Class: ${chalk.magenta(assetClass)}`);
    console.log(`Strategy:    ${chalk.green(options.strategy)}`);
    console.log(`Timeframe:   ${chalk.cyan(timeframe)} | Bars: ${chalk.cyan(bars)}`);
    console.log(`Initial Bal: ${chalk.white('$' + balance.toLocaleString())}`);
    console.log(chalk.dim('Simulating execution with slippage & taker fees...\n'));

    try {
      const strategy = StrategyRegistry.create(options.strategy, [symbol], assetClass);
      const engine = new BacktestEngine(strategy, {
        symbol,
        assetClass,
        timeframe,
        initialBalance: balance
      });

      // Fetch simulated candles through Paper adapter
      const paperAdapter = new PaperExchangeAdapter('sim', assetClass);
      const candles = await paperAdapter.fetchCandles(symbol, timeframe, bars);

      let mtfSeed = undefined;
      if (options.strategy.toLowerCase().startsWith('mtf-') && candles.length > 0) {
        mtfSeed = await TimeframeAggregator.seedFromAdapter(
          (tf, limit) => paperAdapter.fetchCandles(symbol, tf, limit),
          candles[0].timestamp
        );
      }

      const result = await engine.run(candles, mtfSeed);

      const table = new Table({
        head: [chalk.cyan('Performance Metric'), chalk.cyan('Result')],
        colWidths: [32, 28]
      });

      const netProfitStr = (result.netProfit >= 0 ? chalk.green('+$' + result.netProfit.toFixed(2)) : chalk.red('-$' + Math.abs(result.netProfit).toFixed(2)));
      const returnPctStr = (result.returnPercent >= 0 ? chalk.green('+' + result.returnPercent.toFixed(2) + '%') : chalk.red(result.returnPercent.toFixed(2) + '%'));

      table.push(
        ['Initial Capital', `$${result.initialBalance.toLocaleString()}`],
        ['Final Balance', `$${result.finalBalance.toFixed(2)}`],
        ['Net Profit', netProfitStr],
        ['Return %', returnPctStr],
        ['Total Trades', `${result.totalTrades}`],
        ['Win Rate', `${result.winRate.toFixed(1)}% (${result.winningTrades}W / ${result.losingTrades}L)`],
        ['Profit Factor', `${result.profitFactor.toFixed(2)}`],
        ['Max Drawdown', chalk.red(`-${result.maxDrawdownPercent.toFixed(2)}% ($${result.maxDrawdown.toFixed(2)})`)],
        ['Sharpe Ratio (Annualized)', `${result.sharpeRatio}`],
        ['Sortino Ratio', `${result.sortinoRatio}`]
      );

      console.log(table.toString());

      if (result.trades.length > 0) {
        console.log(chalk.bold.yellow(`\nRecent Executed Trades (Last 5 of ${result.trades.length}):`));
        const tradeTable = new Table({
          head: ['Side', 'Price', 'Amount', 'Cost', 'PnL', 'Reason'],
          colWidths: [8, 12, 12, 14, 14, 30]
        });

        for (const t of result.trades.slice(-5)) {
          const pnlColor = (t.pnl ?? 0) >= 0 ? chalk.green : chalk.red;
          tradeTable.push([
            t.side === 'BUY' ? chalk.green(t.side) : chalk.red(t.side),
            `$${t.price.toFixed(2)}`,
            t.amount.toFixed(4),
            `$${t.cost.toFixed(2)}`,
            t.pnl !== undefined ? pnlColor(`$${t.pnl.toFixed(2)}`) : '-',
            t.reason ?? ''
          ]);
        }
        console.log(tradeTable.toString());
      }
      console.log('\n');
    } catch (err: any) {
      console.error(chalk.red(`Backtest failed: ${err.message}`));
    }
  });

// 2. PAPER TRADING COMMAND
program
  .command('paper')
  .description('Start the bot in Multi-Asset Paper Trading mode')
  .option('-p, --port <port>', 'Web Dashboard Port', '4000')
  .action(async (options) => {
    const port = parseInt(options.port, 10);
    console.log(chalk.bold.green('\n========================================================'));
    console.log(chalk.bold.white(`  APEXTRADE MULTI-ASSET ENGINE [PAPER TRADING]`));
    console.log(chalk.bold.green('========================================================'));

    const startingCash = 25000;
    const portfolio = new PortfolioTracker(startingCash, 'USD');
    const riskManager = new RiskManager({
      maxPositionSizeUsd: 15000,
      maxDrawdownPercent: 8.0,
      riskPerTradePercent: 1.5,
      dailyLossLimitUsd: 1500
    }, startingCash);

    const paperAdapter = new PaperExchangeAdapter('paper_main', 'CRYPTO', startingCash);
    await paperAdapter.initialize();

    // Strategies running across asset classes (Gold profile for XAU/Crypto, Forex/Stocks profile for FX/Equities)
    const goldMtfStrategy = new MtfTdiSuperTrendStrategy(['XAU/USD', 'XAG/USD', 'OIL/USD'], 'COMMODITY', { profile: 'GOLD' });
    const cryptoMtfStrategy = new MtfTdiSuperTrendStrategy(['BTC/USDT', 'ETH/USDT'], 'CRYPTO');
    const equityMtfStrategy = new MtfTdiSuperTrendStrategy(['AAPL', 'TSLA'], 'EQUITY');
    const forexMtfStrategy = new MtfTdiSuperTrendStrategy(
      [
        'EUR/USD', 'GBP/USD', 'USD/JPY', 'USD/CHF', 'USD/CAD', 'AUD/USD', 'NZD/USD',
        'USD/MXN', 'USD/SEK', 'USD/NOK', 'USD/SGD', 'USD/HKD', 'USD/ZAR', 'USD/TRY', 'USD/PLN'
      ],
      'FOREX'
    );

    const getMtfSnapshots = () => [
      ...goldMtfStrategy.getLatestSnapshots(),
      ...cryptoMtfStrategy.getLatestSnapshots(),
      ...equityMtfStrategy.getLatestSnapshots(),
      ...forexMtfStrategy.getLatestSnapshots()
    ];

    // Subscribe to events
    eventBus.on('signal', (sig) => {
      console.log(chalk.bold.yellow(`[SIGNAL] [${sig.assetClass}] ${sig.symbol} ${sig.action} - ${sig.reason}`));
    });

    eventBus.on('position:opened', (pos) => {
      console.log(chalk.bold.cyan(`[POSITION OPENED] ${pos.side} ${pos.amount.toFixed(4)} ${pos.symbol} @ $${pos.entryPrice.toFixed(2)}`));
    });

    eventBus.on('position:closed', (pos, pnl) => {
      const color = pnl >= 0 ? chalk.green : chalk.red;
      console.log(chalk.bold(color(`[POSITION CLOSED] ${pos.symbol} Realized PnL: $${pnl.toFixed(2)}`)));
    });

    eventBus.on('risk:breach', (rule, reason) => {
      console.log(chalk.bold.bgRed.white(` [RISK BREACH] ${rule}: ${reason} `));
    });

    const mtfHistories = new Map<string, MtfCandleMap>();
    const higherTimeframes: TimeFrame[] = ['5m', '15m', '1h', '4h', '1d'];

    const getCandles = async (symbol: string, _assetClass: AssetClass, timeframe: TimeFrame, limit: number) => {
      const mtfMap = mtfHistories.get(symbol);
      const list = mtfMap?.[timeframe];
      if (list && list.length > 0) {
        return list.slice(-limit);
      }
      return paperAdapter.fetchCandles(symbol, timeframe, limit);
    };

    // Simulated market loop for paper mode
    const symbols = [
      { sym: 'XAU/USD', asset: 'COMMODITY' as AssetClass, basePrice: 2650, strategy: goldMtfStrategy },
      { sym: 'XAG/USD', asset: 'COMMODITY' as AssetClass, basePrice: 31.50, strategy: goldMtfStrategy },
      { sym: 'OIL/USD', asset: 'COMMODITY' as AssetClass, basePrice: 71.20, strategy: goldMtfStrategy },
      { sym: 'BTC/USDT', asset: 'CRYPTO' as AssetClass, basePrice: 65000, strategy: cryptoMtfStrategy },
      { sym: 'ETH/USDT', asset: 'CRYPTO' as AssetClass, basePrice: 3400, strategy: cryptoMtfStrategy },
      { sym: 'AAPL', asset: 'EQUITY' as AssetClass, basePrice: 185, strategy: equityMtfStrategy },
      { sym: 'TSLA', asset: 'EQUITY' as AssetClass, basePrice: 220, strategy: equityMtfStrategy },
      { sym: 'EUR/USD', asset: 'FOREX' as AssetClass, basePrice: 1.0850, strategy: forexMtfStrategy },
      { sym: 'GBP/USD', asset: 'FOREX' as AssetClass, basePrice: 1.2650, strategy: forexMtfStrategy },
      { sym: 'USD/JPY', asset: 'FOREX' as AssetClass, basePrice: 152.50, strategy: forexMtfStrategy },
      { sym: 'USD/CHF', asset: 'FOREX' as AssetClass, basePrice: 0.8820, strategy: forexMtfStrategy },
      { sym: 'USD/CAD', asset: 'FOREX' as AssetClass, basePrice: 1.3950, strategy: forexMtfStrategy },
      { sym: 'AUD/USD', asset: 'FOREX' as AssetClass, basePrice: 0.6520, strategy: forexMtfStrategy },
      { sym: 'NZD/USD', asset: 'FOREX' as AssetClass, basePrice: 0.5910, strategy: forexMtfStrategy },
      { sym: 'USD/MXN', asset: 'FOREX' as AssetClass, basePrice: 20.3500, strategy: forexMtfStrategy },
      { sym: 'USD/SEK', asset: 'FOREX' as AssetClass, basePrice: 10.9200, strategy: forexMtfStrategy },
      { sym: 'USD/NOK', asset: 'FOREX' as AssetClass, basePrice: 11.1500, strategy: forexMtfStrategy },
      { sym: 'USD/SGD', asset: 'FOREX' as AssetClass, basePrice: 1.3480, strategy: forexMtfStrategy },
      { sym: 'USD/HKD', asset: 'FOREX' as AssetClass, basePrice: 7.7820, strategy: forexMtfStrategy },
      { sym: 'USD/ZAR', asset: 'FOREX' as AssetClass, basePrice: 18.1500, strategy: forexMtfStrategy },
      { sym: 'USD/TRY', asset: 'FOREX' as AssetClass, basePrice: 34.8500, strategy: forexMtfStrategy },
      { sym: 'USD/PLN', asset: 'FOREX' as AssetClass, basePrice: 4.0850, strategy: forexMtfStrategy }
    ];

    const applyCustomPlaybook = async (ruleset: CustomPlaybookRuleset | undefined, target: 'ALL' | 'FOREX_STOCKS' | 'GOLD' = 'ALL') => {
      if (target === 'ALL' || target === 'GOLD') {
        goldMtfStrategy.setRuleset(ruleset);
        cryptoMtfStrategy.setRuleset(ruleset);
      }
      if (target === 'ALL' || target === 'FOREX_STOCKS') {
        forexMtfStrategy.setRuleset(ruleset);
        equityMtfStrategy.setRuleset(ruleset);
      }
      for (const item of symbols) {
        const mtfMap = mtfHistories.get(item.sym);
        const lastM1 = mtfMap?.['1m']?.[mtfMap['1m']!.length - 1];
        if (mtfMap && lastM1) {
          await item.strategy.onMultiTimeframeCandle(item.sym, lastM1, mtfMap);
          const snap = item.strategy.getSymbolSnapshot(item.sym);
          if (snap) eventBus.emit('mtf:snapshot', snap);
        }
      }
    };

    // Launch Dashboard Web Server
    const appServer = createServer({ portfolio, riskManager, paperAdapter, getMtfSnapshots, getCandles, applyCustomPlaybook });
    appServer.server.listen(port, () => {
      console.log(chalk.bold.greenBright(`\n✓ Live Dashboard UI running at: `) + chalk.underline.cyan(`http://localhost:${port}`));
      console.log(chalk.dim(`Running MTF (D1→H4→H1→M15→M5→M1) MACD + TDI + SuperTrend engine across Crypto, Equities, and Forex...\n`));
    });

    // Seed multi-timeframe histories (D1, H4, H1, M15, M5, M1)
    for (const item of symbols) {
      paperAdapter.setMarketPrice(item.sym, item.basePrice);
      const seeded = await TimeframeAggregator.seedFromAdapter(
        (tf, limit) => paperAdapter.fetchCandles(item.sym, tf, limit)
      );
      mtfHistories.set(item.sym, seeded);
    }

    // Tick loop every 3 seconds
    setInterval(async () => {
      for (const item of symbols) {
        const mtfMap = mtfHistories.get(item.sym)!;
        const m1History = mtfMap['1m']!;
        const lastClose = m1History[m1History.length - 1]?.close ?? item.basePrice;
        const change = (Math.random() - 0.49) * (lastClose * 0.002);
        const newClose = lastClose + change;

        const newCandle: Candle = {
          timestamp: Date.now(),
          open: lastClose,
          high: Math.max(lastClose, newClose) + Math.random() * (lastClose * 0.0005),
          low: Math.min(lastClose, newClose) - Math.random() * (lastClose * 0.0005),
          close: newClose,
          volume: Math.floor(Math.random() * 500 + 10)
        };

        m1History.push(newCandle);
        if (m1History.length > 250) m1History.shift();

        for (const tf of higherTimeframes) {
          TimeframeAggregator.pushCandleToTimeframe(mtfMap[tf]!, newCandle, tf);
        }

        // Update portfolio current price
        portfolio.updateMarketPrice(item.sym, newClose);

        // Evaluate MTF Strategy (D1 -> H4 -> H1 -> M15 -> M5 -> M1)
        const signal = await item.strategy.onMultiTimeframeCandle(item.sym, newCandle, mtfMap);
        const snapshot = item.strategy.getSymbolSnapshot(item.sym);
        if (snapshot) {
          eventBus.emit('mtf:snapshot', snapshot);
        }

        if (signal) {
          eventBus.emit('signal', signal);

          // Only auto-execute if autonomous mode is enabled
          if (appServer.getAutoExecute()) {
            const existingPos = portfolio.getPosition(item.sym);

            if (!existingPos && (signal.action === 'BUY' || signal.action === 'SELL')) {
              const riskCheck = riskManager.validateSignal(signal, portfolio.getPositions(), newClose);
              if (riskCheck.allowed && riskCheck.adjustedAmount) {
                portfolio.openPosition(
                  item.sym,
                  item.asset,
                  'paper',
                  signal.action === 'BUY' ? 'LONG' : 'SHORT',
                  riskCheck.adjustedAmount,
                  newClose,
                  riskCheck.stopLoss,
                  riskCheck.takeProfit
                );
              }
            } else if (existingPos && (signal.action === 'CLOSE' || (existingPos.side === 'LONG' && signal.action === 'SELL'))) {
              portfolio.closePosition(item.sym, newClose, 1.0, signal.reason);
            }
          }
        }
      }
    }, 3000);
  });

// 3. DASHBOARD STANDALONE COMMAND
program
  .command('dashboard')
  .description('Launch the ApexTrade Web Dashboard server')
  .option('-p, --port <port>', 'Dashboard port', '4000')
  .action((options) => {
    const port = parseInt(options.port, 10);
    const portfolio = new PortfolioTracker(100000, 'USD');
    const riskManager = new RiskManager({}, 100000);
    const paperAdapter = new PaperExchangeAdapter('dashboard_sim', 'CRYPTO', 100000);

    const appServer = createServer({ portfolio, riskManager, paperAdapter });
    appServer.server.listen(port, () => {
      console.log(chalk.bold.greenBright(`✓ ApexTrade Dashboard UI running at: `) + chalk.underline.cyan(`http://localhost:${port}`));
    });
  });

// 4. MANUAL SPECIFIC TRADE EXECUTION COMMAND
program
  .command('trade')
  .description('Select and execute a specific user-defined trade with institutional risk checks')
  .requiredOption('-s, --symbol <symbol>', 'Ticker or symbol (e.g. BTC/USDT, AAPL, EUR/USD)')
  .option('-a, --asset <asset>', 'Asset class (CRYPTO, EQUITY, FOREX)', 'CRYPTO')
  .requiredOption('--side <side>', 'Trade direction: BUY or SELL')
  .requiredOption('--amount <amount>', 'Order quantity/size', parseFloat)
  .option('--type <type>', 'Order type: MARKET or LIMIT', 'MARKET')
  .option('--price <price>', 'Target execution price (optional for MARKET)', parseFloat)
  .option('--sl <stopLoss>', 'Optional Stop Loss price', parseFloat)
  .option('--tp <takeProfit>', 'Optional Take Profit price', parseFloat)
  .action(async (options) => {
    const symbol = options.symbol;
    const assetClass = options.asset.toUpperCase() as AssetClass;
    const side = options.side.toUpperCase() as 'BUY' | 'SELL';
    const amount = options.amount;
    const type = options.type.toUpperCase() as 'MARKET' | 'LIMIT';
    const sl = options.sl;
    const tp = options.tp;

    console.log(chalk.bold.cyan('\n========================================================'));
    console.log(chalk.bold.white(`  APEXTRADE USER-DIRECTED TRADE EXECUTION`));
    console.log(chalk.bold.cyan('========================================================'));
    console.log(`Submitting Order: ${chalk.bold[side === 'BUY' ? 'green' : 'red'](side)} ${chalk.yellow(amount)} ${chalk.white(symbol)} (${chalk.magenta(assetClass)})`);

    const portfolio = new PortfolioTracker(100000, 'USD');
    const riskManager = new RiskManager({
      maxPositionSizeUsd: 25000,
      maxDrawdownPercent: 10,
      dailyLossLimitUsd: 1500
    }, 100000);

    const paperAdapter = new PaperExchangeAdapter('manual_cli', assetClass, 100000);
    await paperAdapter.initialize();

    // Get current quote
    const ticker = await paperAdapter.fetchTicker(symbol);
    const executionPrice = options.price ?? ticker.last;

    console.log(`Current Quote:    Bid: $${ticker.bid.toFixed(2)} | Ask: $${ticker.ask.toFixed(2)} | Last: $${ticker.last.toFixed(2)}`);
    console.log(`Execution Price:  $${executionPrice.toFixed(2)} (${type})`);

    // 1. Run Pre-Flight Risk Check
    const preFlight = riskManager.validateOrder({ amount, price: executionPrice }, ticker.last);
    if (!preFlight.valid) {
      console.log(chalk.bold.red(`\n✖ Risk Check Failed: ${preFlight.reason}`));
      process.exit(1);
    }

    // 2. Execute Order
    const order = await paperAdapter.createOrder({
      symbol,
      side,
      type,
      amount,
      price: executionPrice,
      stopPrice: sl
    });

    // 3. Open Position in Portfolio
    const pos = portfolio.openPosition(
      symbol,
      assetClass,
      paperAdapter.exchangeId,
      side === 'BUY' ? 'LONG' : 'SHORT',
      amount,
      order.price ?? executionPrice,
      sl,
      tp
    );

    console.log(chalk.bold.green('\n✓ Order Successfully Executed & Position Created!'));
    const table = new Table({
      head: [chalk.cyan('Property'), chalk.cyan('Value')],
      colWidths: [22, 35]
    });

    table.push(
      ['Order ID', order.id],
      ['Status', chalk.green(order.status)],
      ['Asset Class', assetClass],
      ['Side', side === 'BUY' ? chalk.green('BUY (LONG)') : chalk.red('SELL (SHORT)')],
      ['Amount', `${amount}`],
      ['Fill Price', `$${pos.entryPrice.toFixed(2)}`],
      ['Total Cost', `$${(pos.entryPrice * amount).toFixed(2)}`],
      ['Stop Loss', sl ? `$${sl.toFixed(2)}` : chalk.dim('None')],
      ['Take Profit', tp ? `$${tp.toFixed(2)}` : chalk.dim('None')],
      ['Remaining Cash', `$${portfolio.getBalance('USD').free.toFixed(2)}`]
    );

    console.log(table.toString() + '\n');
  });

program.parse(process.argv);
