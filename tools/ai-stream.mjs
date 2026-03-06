#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════
// tools/ai-stream.mjs — MiniMax M2.5 streaming with reasoning
// Source: api/stream.js (SSE → NDJSON conversion)
//
// Uses MiniMax OpenAI-compatible API with reasoning_split for
// live chain-of-thought display.
//
// Usage:
//   node ai-stream.mjs --type trading_plan --symbol BTCUSDT --intent '{"direction":"long","message":"long BTC 1000U"}'
//   node ai-stream.mjs --type market_verdict --symbol BTCUSDT
//   node ai-stream.mjs --type kline_analysis --symbol BTCUSDT
//   node ai-stream.mjs --type plan_chat --message "I want to long BTC" --history '[...]'
//   node ai-stream.mjs --help
//
// Output: NDJSON events to stdout
//   {event:"reasoning", text:"..."}
//   {event:"content", text:"..."}
//   {event:"done", content:"...", reasoning:"...", marketData:{...}}
//   {event:"error", error:"..."}
// ═══════════════════════════════════════════════════════════════

import { parseArgs } from 'node:util';
import {
  SYSTEM_PROMPT_TRADING_PLAN,
  SYSTEM_PROMPT_KLINE_ANALYSIS,
  SYSTEM_PROMPT_PLAN_CHAT,
  SYSTEM_PROMPT_MARKET_VERDICT,
  buildTradingPlanPrompt,
  buildKlineAnalysisPrompt,
} from './prompts.mjs';
import { getInstruments, formatOptionChainForPrompt } from './okx-instruments.mjs';
import { getMarketData } from './market-data.mjs';

const MINIMAX_OPENAI_API = 'https://api.minimax.io/v1/chat/completions';
const MINIMAX_KEY = process.env.MINIMAX_API_KEY;
const MINIMAX_MODEL = 'MiniMax-M2.5-highspeed';

// Allow --help before requiring API key
if (!process.argv.includes('--help') && !process.argv.includes('-h') && !MINIMAX_KEY) {
  console.error('Error: MINIMAX_API_KEY environment variable is required.');
  process.exit(1);
}

function emit(event, data) {
  console.log(JSON.stringify({ event, ...data }));
}

async function streamRequest(opts) {
  const { type, userIntent, symbol, count, existingPlans, message, timeframe, conversationHistory, account } = opts;

  const marketData = await getMarketData(symbol || 'BTCUSDT');
  if (marketData.error) {
    emit('error', { error: marketData.error });
    return;
  }

  let sysPrompt, userMsg, extraMessages = [];

  if (type === 'market_verdict') {
    sysPrompt = SYSTEM_PROMPT_MARKET_VERDICT;
    let accountBalance = 10000;
    if (account) {
      try {
        const { okxGet } = await import('./okx-auth.mjs');
        const bal = await okxGet('/api/v5/account/balance', account);
        const usdtBal = bal.data?.[0]?.details?.find(d => d.ccy === 'USDT');
        if (usdtBal) accountBalance = parseFloat(usdtBal.availBal);
      } catch {}
    }
    userMsg = `## 實時市場數據\nBTC 現價: $${marketData.currentPrice.toLocaleString()}\n24H 漲跌: ${marketData.priceChange24h}\n24H 最高: $${marketData.high24h.toLocaleString()} | 24H 最低: $${marketData.low24h.toLocaleString()}\nEMA7: ${marketData.ema7} | EMA25: ${marketData.ema25}\nRSI(14): ${marketData.rsi}\n趨勢信號: ${marketData.trendSignal}\n資金費率: ${marketData.fundingRate}\n\n## 帳戶可用餘額\n$${accountBalance.toLocaleString()} USDT\n\n請基於以上數據進行大勢研判並給出交易建議。`;

  } else if (type === 'kline_analysis') {
    sysPrompt = SYSTEM_PROMPT_KLINE_ANALYSIS;
    let analysisInput;
    if (message) { try { analysisInput = JSON.parse(message); } catch {} }
    userMsg = analysisInput
      ? `## 交易對：${symbol || 'BTCUSDT'}\n## 時間級別：${timeframe || '4H'}\n## 實時技術指標\n${JSON.stringify(analysisInput, null, 2)}\n\n請基於以上真實指標數據，提供詳細的技術分析。`
      : buildKlineAnalysisPrompt(marketData.candles, symbol || 'BTCUSDT', timeframe || '4H');

  } else if (type === 'plan_chat') {
    sysPrompt = SYSTEM_PROMPT_PLAN_CHAT;
    userMsg = `## 市場參考\nBTC 現價: $${marketData.currentPrice.toLocaleString()} | 24H 變動: ${marketData.priceChange24h}\n\n## 用戶消息\n${message}`;
    extraMessages = conversationHistory || [];

  } else {
    // Default: trading_plan
    const planCount = count || 1;
    sysPrompt = planCount > 1
      ? SYSTEM_PROMPT_TRADING_PLAN.replace('只生成 1 個最適合用戶意圖的計劃', `生成 ${planCount} 個不同風險等級的計劃`).replace('只生成 1 個策略（strategies 數組長度為 1）', `生成 ${planCount} 個策略`)
      : SYSTEM_PROMPT_TRADING_PLAN;

    const intent = userIntent || { direction: 'bullish', message: '我看好 BTC 短期走勢' };
    const intentStr = JSON.stringify(intent).toLowerCase();
    const needsInstruments = intentStr.includes('option') || intentStr.includes('期權') || intentStr.includes('對沖') ||
      intentStr.includes('保護') || intentStr.includes('震盪') || intentStr.includes('grid') || intentStr.includes('網格') ||
      intentStr.includes('dca') || intentStr.includes('bot') || (existingPlans && existingPlans.length > 0);

    if (needsInstruments) {
      try {
        const instruments = await getInstruments();
        if (instruments.optionChain?.length > 0) {
          sysPrompt += formatOptionChainForPrompt(instruments.optionChain, marketData.currentPrice);
        }
      } catch {}
    }

    let accountInfo = { balance: 10000, usedMargin: 0, positions: [] };
    if (account) {
      try {
        const { okxGet } = await import('./okx-auth.mjs');
        const bal = await okxGet('/api/v5/account/balance', account);
        const usdtBal = bal.data?.[0]?.details?.find(d => d.ccy === 'USDT');
        if (usdtBal) accountInfo.balance = parseFloat(usdtBal.availBal);
      } catch {}
    }

    userMsg = buildTradingPlanPrompt(intent, marketData, accountInfo, planCount, existingPlans || []);
  }

  // Call MiniMax streaming API with reasoning
  const mmRes = await fetch(MINIMAX_OPENAI_API, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${MINIMAX_KEY}`,
    },
    body: JSON.stringify({
      model: MINIMAX_MODEL,
      messages: [
        { role: 'system', content: sysPrompt },
        ...extraMessages,
        { role: 'user', content: userMsg },
      ],
      max_tokens: 4096,
      temperature: 0.7,
      stream: true,
      reasoning_split: true,
    }),
  });

  if (!mmRes.ok) {
    const errText = await mmRes.text();
    emit('error', { error: errText });
    return;
  }

  // Parse SSE stream from MiniMax and emit as NDJSON
  let fullReasoning = '';
  let fullContent = '';
  const reader = mmRes.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const data = line.slice(6).trim();
      if (data === '[DONE]') continue;

      try {
        const chunk = JSON.parse(data);
        const delta = chunk.choices?.[0]?.delta;
        if (!delta) continue;

        if (delta.reasoning_details) {
          for (const detail of delta.reasoning_details) {
            if (detail.text) {
              fullReasoning = detail.text;
              emit('reasoning', { text: fullReasoning });
            }
          }
        }

        if (delta.content) {
          fullContent += delta.content;
          emit('content', { text: fullContent });
        }
      } catch {}
    }
  }

  emit('done', { content: fullContent, reasoning: fullReasoning, marketData });
}

// ─── CLI ─────────────────────────────────────────────────────

const HELP = `
ai-stream.mjs — MiniMax M2.5 streaming with chain-of-thought reasoning

Usage:
  node ai-stream.mjs --type <type> [options]

Types:
  trading_plan    Generate trading plan (default)
  market_verdict  Market overview + trading suggestion
  kline_analysis  Technical chart analysis
  plan_chat       Progressive plan info collection

Options:
  --type, -t       Request type (default: trading_plan)
  --symbol, -s     Trading pair (default: BTCUSDT)
  --intent, -i     User intent JSON
  --message, -m    User message
  --account, -a    OKX account for balance lookup
  --history        Conversation history JSON array
  --timeframe      Chart timeframe (default: 4H)
  --count, -c      Number of plans (default: 1)
  --existing       Existing plans JSON array
  --help, -h       Show this help

Output:
  NDJSON events: reasoning, content, done, error
`.trim();

let args;
try {
  args = parseArgs({
    options: {
      type:      { type: 'string', short: 't', default: 'trading_plan' },
      symbol:    { type: 'string', short: 's', default: 'BTCUSDT' },
      intent:    { type: 'string', short: 'i' },
      message:   { type: 'string', short: 'm' },
      account:   { type: 'string', short: 'a' },
      history:   { type: 'string' },
      timeframe: { type: 'string', default: '4H' },
      count:     { type: 'string', short: 'c', default: '1' },
      existing:  { type: 'string' },
      help:      { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });
} catch (err) {
  console.error(`Error: ${err.message}`);
  console.log(HELP);
  process.exit(1);
}

if (args.values.help) { console.log(HELP); process.exit(0); }

try {
  await streamRequest({
    type: args.values.type,
    symbol: args.values.symbol,
    userIntent: args.values.intent ? JSON.parse(args.values.intent) : undefined,
    message: args.values.message,
    account: args.values.account,
    conversationHistory: args.values.history ? JSON.parse(args.values.history) : [],
    timeframe: args.values.timeframe,
    count: parseInt(args.values.count) || 1,
    existingPlans: args.values.existing ? JSON.parse(args.values.existing) : [],
  });
} catch (err) {
  emit('error', { error: err.message });
  process.exit(1);
}
