# CEX Trading Assist Agent — OpenClaw Skill

An autonomous crypto trading assistant for OKX, packaged as an [OpenClaw](https://openclaw.ai) skill. The agent orchestrates real market data, AI-powered trading plan generation (via MiniMax M2.5), and order execution — all through natural conversation with interactive Canvas UI.

## What It Does

- **Generates trading plans** — Tell it "做多 BTC 1000U" and it fetches live market data, calls MiniMax M2.5 for analysis, and produces an actionable plan with entry/TP/SL
- **Executes on OKX** — One-click execution with atomic validation, auto-rollback on failure, and real-time progress tracking
- **Supports all instruments** — Spot, perpetual swaps, futures, options, grid bots
- **Interactive Canvas UI** — Dashboard, charts (TradingView), plan cards, execution progress — all rendered as A2UI-enabled HTML
- **Market intelligence** — K-line analysis, market verdict, KOL post interpretation, position risk assessment

## Architecture

```
User ↔ OpenClaw Chat + Canvas (A2UI)
       ↓ native orchestration (SKILL.md)
Agent invokes Node.js tool scripts via bash
       ↓
MiniMax M2.5 (trading brain) + Binance (data) + OKX (execution)
```

The OpenClaw agent is the **orchestrator**. MiniMax M2.5 is the **trading reasoning engine**. The agent handles intent detection, tool calling, and UI rendering.

## Quick Start

### 1. Clone

```bash
git clone https://github.com/<your-username>/openclaw-cex-trading-agent.git
cd openclaw-cex-trading-agent
```

### 2. Install Dependencies

```bash
./setup.sh
# Or manually: cd tools && npm install
```

### 3. Configure API Keys

```bash
cp .env.example .env
# Edit .env:
#   MINIMAX_API_KEY=sk-...      (required — trading brain)
#   BRAVE_API_KEY=BSA...         (optional — web search)
```

### 4. Configure OKX Credentials

```bash
mkdir -p ~/.okx
cat > ~/.okx/config.toml << 'EOF'
[profiles.demo]
api_key = "your-demo-api-key"
secret_key = "your-demo-secret"
passphrase = "your-passphrase"
simulated = true

[profiles.live]
api_key = "your-live-api-key"
secret_key = "your-live-secret"
passphrase = "your-passphrase"
simulated = false
EOF
chmod 600 ~/.okx/config.toml
```

> Get OKX API keys at: https://www.okx.com/account/my-api
> Enable Demo Trading for safe testing.

### 5. Install as OpenClaw Skill

```bash
# Symlink for development
ln -s $(pwd) ~/.openclaw/skills/cex-trading-agent

# Or copy
cp -r . ~/.openclaw/skills/cex-trading-agent
```

### 6. Start Using

Open OpenClaw and start chatting. The skill activates automatically.

Example prompts:
- "我想做多 BTC 1000U"
- "分析一下 BTC 的 K 線"
- "幫我做一個大勢研判"
- "這個 KOL 說 BTC 要漲到 10 萬，幫我解讀"

## Tool Scripts

All tools are standalone Node.js CLI scripts in `tools/`. Each can be run independently:

| Tool | Description | Auth Required |
|------|-------------|---------------|
| `market-data.mjs` | Live BTC price + technical indicators from Binance | No |
| `okx-account.mjs` | Account balance, positions, config | OKX |
| `okx-orders.mjs` | List/cancel orders | OKX |
| `okx-instruments.mjs` | Live option chain + derivatives | No |
| `ai-chat.mjs` | MiniMax M2.5 non-streaming (8 request types) | MiniMax |
| `ai-stream.mjs` | MiniMax M2.5 streaming with reasoning | MiniMax |
| `okx-execute.mjs` | Atomic plan execution engine (NDJSON output) | OKX |
| `validate-plan.mjs` | P&L recalculation (anti-hallucination) | No |
| `web-search.mjs` | Brave Search API | Brave |

### Test Individual Tools

```bash
# Market data (no auth needed)
node tools/market-data.mjs --symbol BTCUSDT

# Account balance
node tools/okx-account.mjs --account demo

# Option chain
node tools/okx-instruments.mjs --format prompt

# AI chat (needs MINIMAX_API_KEY)
node tools/ai-chat.mjs --type market_verdict --symbol BTCUSDT --account demo

# Execute a plan
node tools/okx-execute.mjs --plan examples/sample-plan.json --account demo
```

## Canvas UI

The `canvas/` directory contains interactive HTML pages rendered by the agent:

- **dashboard.html** — Main view: price, balance, quick actions
- **chart.html** — TradingView Lightweight Charts with indicators
- **plan-card.html** — Trading plan display with execute/adjust buttons
- **plan-loading.html** — AI reasoning stream (chain-of-thought)
- **execution-progress.html** — Step-by-step execution monitor
- **account-panel.html** — Account info, positions, orders

All pages use A2UI attributes (`a2ui-action`, `a2ui-param-*`) for interactive buttons that trigger agent callbacks.

## Safety

- **Demo by default** — All trading uses the demo (simulated) account unless you explicitly switch to live
- **Atomic execution** — All order steps are validated before any are placed. If validation fails, nothing executes
- **Auto-rollback** — If TP/SL placement fails after entry, the entry is automatically reversed
- **Balance protection** — Checks available balance before execution; rejects plans exceeding 80% of available funds
- **P&L validation** — `validate-plan.mjs` recalculates risk/reward from raw params to catch AI hallucination

## License

MIT
