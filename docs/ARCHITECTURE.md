# Architecture

## Overview

This skill replaces a traditional React + Vercel web app with an agent-native architecture:

```
PREVIOUS:                               THIS SKILL:
User ↔ React SPA (4,130 lines)         User ↔ OpenClaw Chat + Canvas
       ↓ HTTP fetch                            ↓ bash tool calls
  Vercel Serverless (10 files)           Node.js CLI scripts (tools/)
       ↓                                       ↓
  MiniMax + Binance + OKX               MiniMax + Binance + OKX (same)
```

## Key Design Decisions

### MiniMax M2.5 stays as trading brain
The agent does NOT generate trading plans. It orchestrates: detecting intent, fetching data, calling MiniMax, validating output, and rendering UI. MiniMax handles all trading reasoning with its specialized prompts.

### NDJSON replaces SSE
Vercel serverless used Server-Sent Events (SSE) for streaming. CLI tools output Newline-Delimited JSON (NDJSON) to stdout instead. The agent reads line-by-line and updates Canvas.

### Atomic execution preserved
The okx-execute.mjs script validates ALL steps before placing ANY orders. If any validation fails, the entire plan is aborted. This safety guarantee is preserved from the original.

### Canvas replaces React
Instead of a 4,130-line React SPA, the agent renders pre-built HTML templates with injected data. Each page is self-contained with inline JavaScript.

## Data Flow

```
1. User: "做多 BTC 1000U"
2. Agent detects GENERATE intent
3. Agent runs: market-data.mjs → {price, indicators}
4. Agent runs: okx-account.mjs → {balance, positions}
5. Agent runs: ai-stream.mjs --type trading_plan → NDJSON stream
6. Agent shows reasoning in plan-loading Canvas
7. Agent runs: validate-plan.mjs → corrected P&L
8. Agent shows plan in plan-card Canvas
9. User clicks "Execute" (A2UI callback)
10. Agent runs: okx-execute.mjs → NDJSON events
11. Agent shows progress in execution-progress Canvas
12. Agent reports result in chat
```

## File Map

| Directory | Purpose |
|-----------|---------|
| `SKILL.md` | Agent orchestration rules (injected into context) |
| `tools/` | Node.js CLI scripts — the "backend" |
| `canvas/` | HTML templates — the "frontend" |
| `examples/` | Reference data structures |
| `docs/` | This documentation |

## Tool Communication

All tools communicate via:
- **Input**: CLI arguments (`--flag value`) or stdin (JSON)
- **Output**: JSON to stdout, debug info to stderr
- **Streaming**: NDJSON (one JSON object per line) for long-running operations

The agent parses stdout JSON and decides what to show the user.
