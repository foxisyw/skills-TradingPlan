#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════
// tools/ai-chat.mjs — MiniMax M2.5 non-streaming chat wrapper
// Source: api/chat.js (the brain of the trading assistant)
//
// Usage:
//   node ai-chat.mjs --type trading_plan --symbol BTCUSDT --intent '{"direction":"long","message":"long BTC 1000U"}'
//   node ai-chat.mjs --type chat --message "What's happening with BTC?"
//   node ai-chat.mjs --type market_verdict --symbol BTCUSDT
//   node ai-chat.mjs --type kline_analysis --symbol BTCUSDT
//   node ai-chat.mjs --type kol_interpret --message "KOL says BTC to 100k"
//   node ai-chat.mjs --type adjust_plan --message '{"params":{...}}' --history '[...]'
//   node ai-chat.mjs --type plan_chat --message "I want to long BTC" --history '[...]'
//   node ai-chat.mjs --type position_risk --position '{"symbol":"BTCUSDT","side":"Long",...}'
//   node ai-chat.mjs --help
//
// Output: JSON to stdout
// ═══════════════════════════════════════════════════════════════

import { parseArgs } from 'node:util';
import {
  SYSTEM_PROMPT_TRADING_PLAN,
  SYSTEM_PROMPT_KOL_INTERPRET,
  SYSTEM_PROMPT_CHAT,
  SYSTEM_PROMPT_PLAN_CHAT,
  SYSTEM_PROMPT_ADJUST_PLAN,
  SYSTEM_PROMPT_KLINE_ANALYSIS,
  SYSTEM_PROMPT_POSITION_RISK,
  SYSTEM_PROMPT_MARKET_VERDICT,
  buildTradingPlanPrompt,
  buildKOLInterpretPrompt,
  buildKlineAnalysisPrompt,
  buildPositionRiskPrompt,
} from './prompts.mjs';
import { getInstruments, formatOptionChainForPrompt } from './okx-instruments.mjs';
import { getMarketData } from './market-data.mjs';

const MINIMAX_API = 'https://api.minimax.io/v1/text/chatcompletion_v2';
const MINIMAX_KEY = process.env.MINIMAX_API_KEY;
const MINIMAX_MODEL = 'MiniMax-M2.5-highspeed';

// Allow --help before requiring API key
if (process.argv.includes('--help') || process.argv.includes('-h')) {
  // Defer to the help handler below — skip API key check
} else if (!MINIMAX_KEY) {
  console.error('Error: MINIMAX_API_KEY environment variable is required.');
  console.error('Set it in .env or export MINIMAX_API_KEY=sk-...');
  process.exit(1);
}

// ─── Web Search (Brave) ──────────────────────────────────────

const BRAVE_SEARCH_KEY = process.env.BRAVE_API_KEY || '';

async function webSearch(query) {
  if (!BRAVE_SEARCH_KEY) return `Web search unavailable (no BRAVE_API_KEY configured).`;
  try {
    const res = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=5&freshness=pw`, {
      headers: { 'X-Subscription-Token': BRAVE_SEARCH_KEY, 'Accept': 'application/json' }
    });
    const data = await res.json();
    if (data.web?.results && data.web.results.length > 0) {
      return data.web.results.slice(0, 5).map(r =>
        `[${r.title}]\n${r.description}\nSource: ${r.url}`
      ).join('\n\n');
    }
    return `No web results found for "${query}".`;
  } catch (e) {
    return `Web search failed: ${e.message}`;
  }
}

// ─── MiniMax Tool Definitions ────────────────────────────────

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Search the web for real-time information about cryptocurrency markets, news, events, token analysis, or any topic.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'The search query' }
        },
        required: ['query']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_crypto_price',
      description: 'Get real-time cryptocurrency price data including current price, 24h change, RSI, EMA, ATR and other technical indicators.',
      parameters: {
        type: 'object',
        properties: {
          symbol: { type: 'string', description: 'Trading pair symbol, e.g. "BTCUSDT"' }
        },
        required: ['symbol']
      }
    }
  }
];

// ─── MiniMax API Call ────────────────────────────────────────

async function callMiniMax(systemPrompt, userMessage, conversationHistory = [], enableTools = false) {
  const messages = [
    { role: 'system', content: systemPrompt },
    ...conversationHistory,
    { role: 'user', content: userMessage }
  ];

  const body = {
    model: MINIMAX_MODEL,
    messages,
    max_tokens: 4096,
    temperature: 0.7,
  };
  if (enableTools) {
    body.tools = TOOLS;
    body.tool_choice = 'auto';
  }

  const res = await fetch(MINIMAX_API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${MINIMAX_KEY}` },
    body: JSON.stringify(body),
  });

  const data = await res.json();
  if (data.base_resp?.status_code !== 0) {
    throw new Error(`MiniMax error: ${data.base_resp?.status_msg || 'Unknown error'}`);
  }

  const msg = data.choices[0].message;
  const content = msg.content || '';

  // Check for tool calls - both structured and inline XML format
  const hasStructuredToolCalls = msg.tool_calls && msg.tool_calls.length > 0;
  const inlineToolMatch = content.match(/<minimax:tool_call>[\s\S]*?<invoke name="(\w+)">([\s\S]*?)<\/invoke>[\s\S]*?<\/minimax:tool_call>/g);
  const hasInlineToolCalls = inlineToolMatch && inlineToolMatch.length > 0;

  if (hasStructuredToolCalls || hasInlineToolCalls) {
    let toolCalls = [];

    if (hasStructuredToolCalls) {
      toolCalls = msg.tool_calls.map(tc => ({
        id: tc.id,
        name: tc.function.name,
        args: JSON.parse(tc.function.arguments || '{}'),
      }));
    } else if (hasInlineToolCalls) {
      inlineToolMatch.forEach((match, i) => {
        const nameMatch = match.match(/<invoke name="(\w+)">/);
        const paramMatches = [...match.matchAll(/<parameter name="(\w+)">([\s\S]*?)<\/parameter>/g)];
        const args = {};
        paramMatches.forEach(pm => { args[pm[1]] = pm[2].trim(); });
        toolCalls.push({ id: `inline_tool_${i}`, name: nameMatch?.[1] || '', args });
      });
    }

    // Execute each tool call
    const toolResults = [];
    for (const tc of toolCalls) {
      let toolResult = '';
      if (tc.name === 'web_search') {
        toolResult = await webSearch(tc.args.query || '');
      } else if (tc.name === 'get_crypto_price') {
        try {
          const md = await getMarketData(tc.args.symbol || 'BTCUSDT');
          toolResult = JSON.stringify(md, null, 2);
        } catch (e) { toolResult = `Failed to get price: ${e.message}`; }
      }
      toolResults.push({ id: tc.id, name: tc.name, result: toolResult });
    }

    // Build follow-up with tool results
    if (hasStructuredToolCalls) {
      messages.push({ role: 'assistant', content: content, tool_calls: msg.tool_calls });
      for (const tr of toolResults) {
        messages.push({ role: 'tool', tool_call_id: tr.id, content: tr.result });
      }
    } else {
      const resultsText = toolResults.map(tr => `[${tr.name} result for "${toolCalls.find(tc => tc.id === tr.id)?.args?.query || ''}"]\n${tr.result}`).join('\n\n');
      messages.push({ role: 'assistant', content: content });
      messages.push({ role: 'user', content: `以下是工具執行結果，請根據這些結果回答用戶的問題：\n\n${resultsText}` });
    }

    const res2 = await fetch(MINIMAX_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${MINIMAX_KEY}` },
      body: JSON.stringify({ model: MINIMAX_MODEL, messages, max_tokens: 4096, temperature: 0.7 }),
    });
    const data2 = await res2.json();
    if (data2.base_resp?.status_code !== 0) throw new Error(`MiniMax error: ${data2.base_resp?.status_msg}`);
    let finalContent = data2.choices[0].message.content || '';
    finalContent = finalContent.replace(/<minimax:tool_call>[\s\S]*?<\/minimax:tool_call>/g, '').replace(/<\/?minimax:[^>]*>/g, '').trim();
    if (!finalContent) finalContent = toolResults.map(tr => tr.result).join('\n\n');
    return finalContent;
  }

  const cleaned = content.replace(/<minimax:tool_call>[\s\S]*?<\/minimax:tool_call>/g, '').trim();
  if (!cleaned) return '{"reply":"抱歉，我暫時無法處理這個問題。請重新輸入或換個方式描述。","planReady":false,"needMoreInfo":[],"plan":null}';
  return cleaned;
}

// ─── JSON Extraction ─────────────────────────────────────────

function extractJSON(text) {
  try { return JSON.parse(text); } catch {}
  const match = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (match) try { return JSON.parse(match[1].trim()); } catch {}
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start !== -1 && end > start) try { return JSON.parse(text.slice(start, end + 1)); } catch {}
  return null;
}

// ─── Request Handler ─────────────────────────────────────────

async function handleRequest(opts) {
  const { type, message, symbol, conversationHistory, userIntent, position, timeframe, count, existingPlans, account } = opts;

  const marketData = await getMarketData(symbol || 'BTCUSDT');
  if (marketData.error) throw new Error(marketData.error);

  let response;

  switch (type) {
    case 'trading_plan': {
      const planCount = count || 1;
      let sysPrompt = planCount > 1
        ? SYSTEM_PROMPT_TRADING_PLAN.replace('只生成 1 個最適合用戶意圖的計劃', `生成 ${planCount} 個不同風險等級的計劃`).replace('只生成 1 個策略（strategies 數組長度為 1）', `生成 ${planCount} 個策略`)
        : SYSTEM_PROMPT_TRADING_PLAN;

      const intent = userIntent || { direction: 'bullish', message: message || '我看好 BTC 短期走勢' };
      const intentStr = JSON.stringify(intent).toLowerCase();
      const needsOptions = intentStr.includes('option') || intentStr.includes('期權') || intentStr.includes('對沖') ||
        intentStr.includes('保護') || intentStr.includes('hedge') || intentStr.includes('put') || intentStr.includes('call') ||
        intentStr.includes('震盪') || intentStr.includes('straddle') || intentStr.includes('strangle');
      const needsBots = intentStr.includes('grid') || intentStr.includes('網格') || intentStr.includes('dca') ||
        intentStr.includes('定投') || intentStr.includes('bot') || intentStr.includes('機器人');

      if (needsOptions || needsBots || (existingPlans && existingPlans.length > 0)) {
        try {
          const instruments = await getInstruments();
          if (instruments.optionChain && instruments.optionChain.length > 0) {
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

      const userMsg = buildTradingPlanPrompt(intent, marketData, accountInfo, planCount, existingPlans || []);
      const raw = await callMiniMax(sysPrompt, userMsg);
      const parsed = extractJSON(raw);
      response = { type: 'trading_plan', data: parsed, raw: parsed ? undefined : raw, marketData };
      break;
    }

    case 'kol_interpret': {
      const userMsg = buildKOLInterpretPrompt(message, marketData);
      const raw = await callMiniMax(SYSTEM_PROMPT_KOL_INTERPRET, userMsg);
      const parsed = extractJSON(raw);
      response = { type: 'kol_interpret', data: parsed, raw: parsed ? undefined : raw, marketData };
      break;
    }

    case 'kline_analysis': {
      let analysisInput;
      if (message) { try { analysisInput = JSON.parse(message); } catch {} }
      const userMsg = analysisInput
        ? `## 交易對：${symbol || 'BTCUSDT'}\n## 時間級別：${timeframe || '4H'}\n## 實時技術指標（由前端 technicalindicators 庫計算）\n${JSON.stringify(analysisInput, null, 2)}\n\n請基於以上真實指標數據，提供詳細的技術分析。`
        : buildKlineAnalysisPrompt(marketData.candles, symbol || 'BTCUSDT', timeframe || '4H');
      const raw = await callMiniMax(SYSTEM_PROMPT_KLINE_ANALYSIS, userMsg);
      const parsed = extractJSON(raw);
      response = { type: 'kline_analysis', data: parsed, raw: parsed ? undefined : raw, marketData };
      break;
    }

    case 'position_risk': {
      const pos = position || { symbol: 'BTCUSDT', side: 'Long', size: 0.0001, entryPrice: 69618.2, leverage: 5, margin: 1.39 };
      const userMsg = buildPositionRiskPrompt(pos, marketData);
      const raw = await callMiniMax(SYSTEM_PROMPT_POSITION_RISK, userMsg);
      const parsed = extractJSON(raw);
      response = { type: 'position_risk', data: parsed, raw: parsed ? undefined : raw, marketData };
      break;
    }

    case 'adjust_plan': {
      const adjustContext = `## 當前計劃參數\n${message}\n\n## 用戶要求\n${conversationHistory?.length > 0 ? conversationHistory[conversationHistory.length - 1]?.content : message}`;
      const adjustRaw = await callMiniMax(SYSTEM_PROMPT_ADJUST_PLAN, adjustContext, conversationHistory || []);
      const adjustParsed = extractJSON(adjustRaw);
      response = { type: 'adjust_plan', data: adjustParsed, raw: adjustParsed ? undefined : adjustRaw, marketData };
      break;
    }

    case 'plan_chat': {
      const planContext = `## 市場參考（僅在生成計劃時使用，對話中不要主動提及）\nBTC 現價: $${marketData.currentPrice.toLocaleString()} | 24H 變動: ${marketData.priceChange24h}\n\n## 用戶消息\n${message}`;
      const raw = await callMiniMax(SYSTEM_PROMPT_PLAN_CHAT, planContext, conversationHistory || []);
      const parsed = extractJSON(raw);
      response = { type: 'plan_chat', data: parsed, raw: parsed ? undefined : raw, marketData };
      break;
    }

    case 'chat': {
      const contextMsg = `## 當前市場數據\nBTC 價格: $${marketData.currentPrice.toLocaleString()} (${marketData.priceChange24h})\n趨勢信號: ${marketData.trendSignal === 'bullish' ? '偏多' : '偏空'}\nRSI: ${marketData.rsi} | 資金費率: ${marketData.fundingRate}\n\n## 用戶消息\n${message}`;
      const raw = await callMiniMax(SYSTEM_PROMPT_CHAT, contextMsg, conversationHistory || [], true);
      response = { type: 'chat', message: raw, marketData };
      break;
    }

    case 'market_verdict': {
      let accountBalance = 10000;
      if (account) {
        try {
          const { okxGet } = await import('./okx-auth.mjs');
          const bal = await okxGet('/api/v5/account/balance', account);
          const usdtBal = bal.data?.[0]?.details?.find(d => d.ccy === 'USDT');
          if (usdtBal) accountBalance = parseFloat(usdtBal.availBal);
        } catch {}
      }

      const verdictMsg = `## 實時市場數據\nBTC 現價: $${marketData.currentPrice.toLocaleString()}\n24H 漲跌: ${marketData.priceChange24h}\n24H 最高: $${marketData.high24h.toLocaleString()} | 24H 最低: $${marketData.low24h.toLocaleString()}\nEMA7: ${marketData.ema7} | EMA25: ${marketData.ema25}\nRSI(14): ${marketData.rsi}\n趨勢信號: ${marketData.trendSignal}\n資金費率: ${marketData.fundingRate}\n\n## 帳戶可用餘額\n$${accountBalance.toLocaleString()} USDT\n\n請基於以上數據進行大勢研判並給出交易建議。`;
      const raw = await callMiniMax(SYSTEM_PROMPT_MARKET_VERDICT, verdictMsg);
      const parsed = extractJSON(raw);
      response = { type: 'market_verdict', data: parsed, raw: parsed ? undefined : raw, marketData };
      break;
    }

    default:
      throw new Error(`Unknown type: ${type}. Use: trading_plan, kol_interpret, kline_analysis, position_risk, market_verdict, adjust_plan, plan_chat, chat`);
  }

  return response;
}

// ─── CLI ─────────────────────────────────────────────────────

const HELP = `
ai-chat.mjs — MiniMax M2.5 non-streaming chat (the trading brain)

Usage:
  node ai-chat.mjs --type <type> [options]

Types:
  trading_plan    Generate trading plan(s)
  kol_interpret   Interpret a KOL/influencer trading post
  kline_analysis  Technical chart analysis
  position_risk   Position risk assessment
  market_verdict  Market overview + trading suggestion
  adjust_plan     Adjust an existing plan
  plan_chat       Progressive plan info collection
  chat            General conversation (with web search)

Options:
  --type, -t       Request type (required)
  --message, -m    User message or context
  --symbol, -s     Trading pair (default: BTCUSDT)
  --intent, -i     User intent JSON (for trading_plan)
  --account, -a    OKX account for balance lookup (default: none)
  --history        Conversation history JSON array
  --position       Position JSON (for position_risk)
  --timeframe      Chart timeframe (default: 4H)
  --count, -c      Number of plans to generate (default: 1)
  --existing       Existing plans JSON array (for variety)
  --help, -h       Show this help

Output:
  JSON with: type, data (parsed), raw (if parse failed), marketData
`.trim();

let args;
try {
  args = parseArgs({
    options: {
      type:      { type: 'string', short: 't' },
      message:   { type: 'string', short: 'm' },
      symbol:    { type: 'string', short: 's', default: 'BTCUSDT' },
      intent:    { type: 'string', short: 'i' },
      account:   { type: 'string', short: 'a' },
      history:   { type: 'string' },
      position:  { type: 'string' },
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

if (!args.values.type) {
  console.error('Error: --type is required.');
  console.log(HELP);
  process.exit(1);
}

try {
  const result = await handleRequest({
    type: args.values.type,
    message: args.values.message,
    symbol: args.values.symbol,
    userIntent: args.values.intent ? JSON.parse(args.values.intent) : undefined,
    account: args.values.account,
    conversationHistory: args.values.history ? JSON.parse(args.values.history) : [],
    position: args.values.position ? JSON.parse(args.values.position) : undefined,
    timeframe: args.values.timeframe,
    count: parseInt(args.values.count) || 1,
    existingPlans: args.values.existing ? JSON.parse(args.values.existing) : [],
  });
  console.log(JSON.stringify(result, null, 2));
} catch (err) {
  console.error(`Failed: ${err.message}`);
  process.exit(1);
}
