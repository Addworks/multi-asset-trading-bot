# ApexTrade | Multi-Asset Algorithmic Trading Platform

An enterprise-grade, modular algorithmic trading bot built in TypeScript & Node.js. ApexTrade is designed for multi-asset execution across **Crypto**, **US Equities & ETFs**, and **Forex**, featuring robust risk guardrails, an event-driven backtesting engine, paper trading simulation, and a live web dashboard.

---

## ⚡ Execution Modes: Full Automation vs. User-Directed Trades

ApexTrade supports **three distinct operating modes**, giving you complete control over how trades are executed:

### 1. 🤖 Full Autonomous Mode
- The bot streams live/simulated market data across Crypto, Equities, and Forex.
- Built-in strategies (RSI Momentum, EMA Trend Cross, Bollinger Mean Reversion) continuously evaluate signals.
- Signals passing institutional risk checks (drawdown limit, position sizing, daily loss limit) are **automatically placed and executed** without manual intervention.

### 2. 🧑‍✈️ Copilot / Signal Approval Mode
- The bot scans all markets and generates strategy signals with entry prices, dynamic stop-loss, and take-profit targets.
- Instead of auto-executing, signals appear in the **Pending Approvals** feed in the Web Dashboard.
- You review the setup, confidence score, and targets, then click **"Approve"** to execute or **"✕"** to dismiss.

### 3. 🎯 User-Directed Direct Trades (Manual Order Ticket)
- Place specific, bespoke trades on demand at any time through the **Web Dashboard Order Ticket** or the **CLI**:
  ```bash
  # Execute a specific Bitcoin trade with custom Stop-Loss and Take-Profit
  npm run dev trade -- --symbol BTC/USDT --asset CRYPTO --side BUY --amount 0.05 --type MARKET --sl 63000 --tp 68000

  # Execute an Apple stock order
  npm run dev trade -- --symbol AAPL --asset EQUITY --side BUY --amount 10 --type MARKET

  # Execute a Forex EUR/USD position
  npm run dev trade -- --symbol EUR/USD --asset FOREX --side BUY --amount 10000 --type MARKET
  ```
- All manual trades pass through the `RiskManager` pre-flight checks (balance check, max position size, and slippage guard) before execution.

| Asset Class | Primary Adapters / Platforms | Execution Modes | Example Instruments |
| :--- | :--- | :--- | :--- |
| **Crypto** | **CCXT Unified API** (Binance, Bybit, Coinbase, OKX, Kraken) | Spot, Paper, Live | `BTC/USDT`, `ETH/USDT`, `SOL/USDT` |
| **US Equities** | **Alpaca Markets** (REST & WebSocket v2) | Paper, Live | `AAPL`, `TSLA`, `SPY`, `NVDA`, `QQQ` |
| **Forex** | **OANDA v20 REST API** / MT5 Bridge | Practice, Live | `EUR/USD`, `GBP/USD`, `USD/JPY` |

---

## 🏗 System Architecture

```mermaid
flowchart TD
    subgraph MarketData ["Market Feeds & Connectors"]
        CCXT["CCXT Adapter (Crypto)"]
        ALPACA["Alpaca Adapter (Equities)"]
        OANDA["OANDA Adapter (Forex)"]
        PAPER["Paper Simulation Adapter"]
    end

    subgraph CoreEngine ["ApexTrade Event-Driven Core"]
        BUS["BotEventBus (node:events)"]
        RISK["RiskManager (Drawdown & Circuit Breaker)"]
        PORT["PortfolioTracker (Multi-Asset Balances & PnL)"]
        STRAT["Strategy Engine (RSI, EMA Cross, Bollinger)"]
    end

    subgraph ExecutionLab ["Simulation & Execution"]
        BACKTEST["Backtesting Replay Engine (Sharpe / Sortino)"]
        PAPER_ENG["Real-Time Paper Trading Runner"]
    end

    subgraph UserInterface ["Monitoring & Control"]
        DASH["Web Dashboard UI (Chart.js / Dark Mode)"]
        CLI["Command-Line Interface (Commander.js)"]
        WS["WebSocket & REST API Server"]
    end

    MarketData --> BUS
    BUS --> STRAT
    STRAT --> RISK
    RISK --> PORT
    PORT --> BUS
    BUS --> WS
    WS --> DASH
    BUS --> CLI
    STRAT --> BACKTEST
```

---

## 📊 Client Multi-Timeframe Scalping Strategy (`mtf-scalping`)

Built to replicate the client's MT5 setup (`MACD.mq5`, `Traders_Dynamic_Index_Visual_Alerts_MT5_-_By_TFlab_V1.2`, and `SuperTrend_Plus_MT5_by_TFLab`):
- **D1 Trend Bias**: Daily MT5 MACD (12, 26, 9 SMA signal) sets directional bias (`BUY` / `SELL`).
- **H4 & H1 Alignment**: Higher timeframes must follow the D1 MACD trend or twist.
- **M15 Anchor Setup**: M15 MACD twist + SuperTrend signal marks the **M15 Horizontal Reference Line** and Vertical anchor timestamp, confirmed by TDI crossing below/above the Yellow Market Base Line.
- **M5 Confirmation**: M5 MACD pre-twist (5-bar convergence) or twist, SuperTrend within 1–2 candles, candle close beyond the M15 Horizontal Line, and TDI Yellow-line crossover.
- **M1 Execution Trigger**: M1 MACD + SuperTrend alignment, candle close beyond the M15 Horizontal Line, and TDI reversing out of Oversold (`<= 32`) or Overbought (`>= 68`) across the Yellow line.
- **Counter-Trend Scalp (`NB` Rule)**: Optional counter-trend scalp (`±1000 points` target) when M1 TDI reaches extremes (`>= 68` or `<= 32`) against a SuperTrend signal.

---

## 🛡️ Risk Management Guardrails

ApexTrade implements strict institutional risk controls:
- **Max Drawdown Circuit Breaker**: Automatically trips and halts all automated order submission if the portfolio drops beyond a configurable drawdown threshold (e.g., 10%).
- **Daily Loss Limit**: Automatically freezes trading for the remainder of the day if daily realized/unrealized loss breaches the limit (e.g., -$500).
- **Fractional Position Sizing**: Dynamic order sizing calculated based on account equity, ATR volatility, and stop-loss distance.
- **Max Open Positions Limit**: Prevents portfolio over-concentration across correlated pairs.
- **Pre-Flight Slippage Bounds**: Rejects orders if bid/ask spread or fill slippage exceeds allowable tolerances.

---

## 🚀 Quick Start

### 1. Installation

```bash
cd C:\Source_Custom\multi-asset-trading-bot
npm install
npm run build
```

### 2. Environment Configuration

Copy `.env.example` to `.env` and fill in API keys as needed:
```bash
cp .env.example .env
```
*(Note: If API keys are omitted, the engine automatically runs in simulated paper mode with zero configuration needed).*

### 3. Run Automated Tests

ApexTrade includes a comprehensive unit test suite covering indicators, risk controls, and backtesting:
```bash
npm test
```

### 4. Run Backtests via CLI

Test any strategy across historical candle data with full performance analytics:
```bash
# Test Momentum RSI Strategy on Bitcoin
npm run dev backtest -- --symbol BTC/USDT --asset CRYPTO --strategy momentum-rsi --bars 300

# Test EMA Trend Following on Apple Stock
npm run dev backtest -- --symbol AAPL --asset EQUITY --strategy trend-ema --bars 300

# Test Bollinger Mean Reversion on Forex EUR/USD
npm run dev backtest -- --symbol EUR/USD --asset FOREX --strategy mean-reversion --bars 300
```

### 5. Launch Paper Trading Engine & Live Web Dashboard

Run the paper trading engine with real-time multi-asset strategy evaluation and open the live web dashboard:
```bash
npm run paper
```
Then navigate to: **[http://localhost:4000](http://localhost:4000)**

---

## 📊 Performance Metrics Provided

When running backtests, the engine computes:
- **Net Profit & Total Return %**
- **Win Rate %** (Winning vs. Losing trades)
- **Profit Factor** (Gross Profits / Gross Losses)
- **Maximum Drawdown % and Peak Drawdown in USD**
- **Annualized Sharpe Ratio**
- **Downside-Adjusted Sortino Ratio**
- **Full Trade Ledger & Continuous Equity Curve**

---

## 📂 Project Directory Structure

```
multi-asset-trading-bot/
├── package.json              # Project dependencies & scripts
├── tsconfig.json             # TypeScript compiler settings
├── .env.example              # Sample environment configuration
├── src/
│   ├── adapters/             # Unified Exchange Adapters
│   │   ├── base.ts           # IExchangeAdapter interface
│   │   ├── crypto/           # CCXT Unified Crypto Adapter
│   │   ├── equities/         # Alpaca Markets Equities Adapter
│   │   ├── forex/            # OANDA v20 Forex Adapter
│   │   └── paper/            # Paper simulation exchange engine
│   ├── backtest/             # Backtesting replay runner & metrics
│   │   ├── engine.ts         # Candle replay & order matching
│   │   └── metrics.ts        # Sharpe, Sortino, Drawdown calculator
│   ├── cli/                  # Command-line interface commands
│   │   └── index.ts
│   ├── config/               # Zod environment schema & parser
│   ├── core/                 # Central event bus, portfolio & risk manager
│   │   ├── events.ts         # BotEventBus
│   │   ├── portfolio.ts      # Multi-asset portfolio tracker
│   │   ├── risk.ts           # Risk guardrails & circuit breakers
│   │   └── types.ts          # Core domain models
│   ├── indicators/           # Technical indicators (RSI, EMA, ATR, MACD, BBands)
│   ├── server/               # REST API & WebSocket server
│   │   ├── server.ts
│   │   └── static/           # Responsive Trading Web Dashboard
│   └── strategies/           # Pluggable trading strategy library
│       ├── base.ts           # BaseStrategy abstract class
│       ├── mean-reversion.ts # Bollinger Bands mean reversion
│       ├── momentum-rsi.ts   # Multi-Asset Momentum RSI + Trend
│       ├── trend-ema.ts      # Dual EMA Golden/Death cross
│       └── registry.ts       # Strategy factory & registry
└── tests/                    # Unit & integration test suites
```
