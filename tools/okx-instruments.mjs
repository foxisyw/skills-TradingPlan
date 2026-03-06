#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════
// tools/okx-instruments.mjs — Live option chain + futures/swap instruments
// Source: api/okx-instruments.js (public endpoints, no auth)
//
// Usage:
//   node okx-instruments.mjs                    # Full JSON output
//   node okx-instruments.mjs --format prompt    # AI-prompt format
//   node okx-instruments.mjs --help
//
// Exports: getInstruments, getOptionTicker, formatOptionChainForPrompt
// ═══════════════════════════════════════════════════════════════

import { parseArgs } from 'node:util';

const OKX_BASE = 'https://www.okx.com';
let cache = { data: null, ts: 0 };
const CACHE_TTL = 5 * 60 * 1000;

async function fetchJSON(url) {
  const res = await fetch(url);
  const data = await res.json();
  if (data.code !== '0') throw new Error(`OKX public API error: ${data.msg}`);
  return data.data || [];
}

function parseExpiry(expTimeMs) {
  return new Date(parseInt(expTimeMs)).toISOString().split('T')[0];
}

function daysUntil(dateStr) {
  const now = new Date();
  const target = new Date(dateStr + 'T00:00:00Z');
  return Math.ceil((target - now) / (1000 * 60 * 60 * 24));
}

// ─── Option Chain Builder ────────────────────────────────────

async function buildOptionChain(underlying = 'BTC-USD') {
  const [instruments, summaries, tickers] = await Promise.all([
    fetchJSON(`${OKX_BASE}/api/v5/public/instruments?instType=OPTION&instFamily=${underlying}`),
    fetchJSON(`${OKX_BASE}/api/v5/public/opt-summary?instFamily=${underlying}`),
    fetchJSON(`${OKX_BASE}/api/v5/market/tickers?instType=OPTION&instFamily=${underlying}`).catch(() => []),
  ]);

  const summaryMap = {};
  for (const s of summaries) summaryMap[s.instId] = s;
  const tickerMap = {};
  for (const t of tickers) tickerMap[t.instId] = t;

  const chain = {};
  for (const inst of instruments) {
    if (inst.state !== 'live') continue;
    const expiry = parseExpiry(inst.expTime);
    const days = daysUntil(expiry);
    if (days < 0 || days > 90) continue;

    const strike = parseFloat(inst.stk);
    const summary = summaryMap[inst.instId];
    const ticker = tickerMap[inst.instId];

    if (!chain[expiry]) chain[expiry] = { expiry, daysToExpiry: days, contracts: [] };

    chain[expiry].contracts.push({
      instId: inst.instId,
      optType: inst.optType,
      strike,
      ctMult: parseFloat(inst.ctMult),
      ctVal: parseFloat(inst.ctVal),
      minSz: parseFloat(inst.minSz),
      lotSz: parseFloat(inst.lotSz),
      settleCcy: inst.settleCcy,
      delta: summary ? parseFloat(summary.delta) : null,
      gamma: summary ? parseFloat(summary.gamma) : null,
      theta: summary ? parseFloat(summary.theta) : null,
      vega: summary ? parseFloat(summary.vega) : null,
      markVol: summary ? parseFloat(summary.markVol) : null,
      lever: summary ? parseFloat(summary.lever) : null,
      bidPx: ticker ? parseFloat(ticker.bidPx || '0') : null,
      askPx: ticker ? parseFloat(ticker.askPx || '0') : null,
      last: ticker ? parseFloat(ticker.last || '0') : null,
      vol24h: ticker ? parseFloat(ticker.vol24h || '0') : null,
    });
  }

  return Object.values(chain).sort((a, b) => a.daysToExpiry - b.daysToExpiry).slice(0, 4);
}

// ─── Swap & Futures Builder ──────────────────────────────────

async function buildSwapAndFutures(underlying = 'BTC-USDT') {
  const [swaps, futures] = await Promise.all([
    fetchJSON(`${OKX_BASE}/api/v5/public/instruments?instType=SWAP&instFamily=${underlying}`).catch(() => []),
    fetchJSON(`${OKX_BASE}/api/v5/public/instruments?instType=FUTURES&instFamily=${underlying}`).catch(() => []),
  ]);

  return {
    swaps: swaps.filter(s => s.state === 'live').map(s => ({
      instId: s.instId, ctVal: s.ctVal, ctMult: s.ctMult,
      minSz: s.minSz, lotSz: s.lotSz, lever: s.lever, settleCcy: s.settleCcy,
    })),
    futures: futures.filter(f => f.state === 'live').map(f => ({
      instId: f.instId, expiry: parseExpiry(f.expTime),
      ctVal: f.ctVal, minSz: f.minSz, lotSz: f.lotSz, lever: f.lever, settleCcy: f.settleCcy,
    })),
  };
}

// ─── Public API: getInstruments ──────────────────────────────

export async function getInstruments(forceRefresh = false) {
  if (!forceRefresh && cache.data && Date.now() - cache.ts < CACHE_TTL) {
    return cache.data;
  }
  const [optionChain, derivs] = await Promise.all([
    buildOptionChain('BTC-USD'),
    buildSwapAndFutures('BTC-USDT'),
  ]);
  const result = { optionChain, swaps: derivs.swaps, futures: derivs.futures, ts: Date.now() };
  cache = { data: result, ts: Date.now() };
  return result;
}

// ─── Public API: getOptionTicker ─────────────────────────────

export async function getOptionTicker(instId) {
  try {
    const data = await fetchJSON(`${OKX_BASE}/api/v5/market/ticker?instId=${encodeURIComponent(instId)}`);
    if (data && data.length > 0) {
      return {
        instId: data[0].instId,
        bidPx: parseFloat(data[0].bidPx || '0'),
        askPx: parseFloat(data[0].askPx || '0'),
        last: parseFloat(data[0].last || '0'),
        vol24h: parseFloat(data[0].vol24h || '0'),
        bidSz: parseFloat(data[0].bidSz || '0'),
        askSz: parseFloat(data[0].askSz || '0'),
      };
    }
    return null;
  } catch { return null; }
}

// ─── Public API: formatOptionChainForPrompt ──────────────────
// This is used by ai-chat.mjs to inject option data into MiniMax prompts.
// Must match exactly what MiniMax expects.

export function formatOptionChainForPrompt(optionChain, currentPrice) {
  if (!optionChain || optionChain.length === 0) return '';

  const priceLow = currentPrice * 0.85;
  const priceHigh = currentPrice * 1.15;

  let text = `\n## 當前 OKX 可交易 BTC 期權合約（真實數據，你必須從中選擇）\n`;
  text += `BTC 現價: $${currentPrice.toLocaleString()}\n`;
  text += `合約規格: 1張合約 = ctMult(0.01) × ctVal(1) = 0.01 BTC\n`;
  text += `權利金單位: BTC (askPx 就是你要填入 premiumBtc 的值)\n`;
  text += `權利金 USD 換算: premiumUsd = askPx × 0.01 × BTC現價 × contracts\n\n`;

  for (const expGroup of optionChain) {
    const relevant = expGroup.contracts.filter(c => c.strike >= priceLow && c.strike <= priceHigh);
    if (relevant.length === 0) continue;

    const strikes = [...new Set(relevant.map(c => c.strike))].sort((a, b) => a - b);

    text += `### 到期日: ${expGroup.expiry} (${expGroup.daysToExpiry}天後)\n`;

    for (const strike of strikes) {
      const call = relevant.find(c => c.strike === strike && c.optType === 'C');
      const put = relevant.find(c => c.strike === strike && c.optType === 'P');

      const callAskPx = call?.askPx || 0;
      const putAskPx = put?.askPx || 0;
      const callBidPx = call?.bidPx || 0;
      const putBidPx = put?.bidPx || 0;
      const callPremiumUsd = callAskPx > 0 ? `$${(callAskPx * 0.01 * currentPrice).toFixed(2)}` : 'N/A';
      const putPremiumUsd = putAskPx > 0 ? `$${(putAskPx * 0.01 * currentPrice).toFixed(2)}` : 'N/A';
      const callDelta = call?.delta ? call.delta.toFixed(3) : 'N/A';
      const putDelta = put?.delta ? put.delta.toFixed(3) : 'N/A';

      let moneyness;
      if (Math.abs(strike - currentPrice) / currentPrice < 0.02) moneyness = 'ATM';
      else if ((call && strike < currentPrice) || (put && strike > currentPrice)) moneyness = 'ITM';
      else moneyness = 'OTM';

      const callIV = call?.markVol ? `IV=${(call.markVol * 100).toFixed(1)}%` : '';
      const putIV = put?.markVol ? `IV=${(put.markVol * 100).toFixed(1)}%` : '';
      const callVol = call?.vol24h ? `vol24h=${call.vol24h}` : '';
      const putVol = put?.vol24h ? `vol24h=${put.vol24h}` : '';

      text += `- Strike $${strike.toLocaleString()} [${moneyness}]:\n`;
      if (call) text += `  Call instId=${call.instId} bid=${callBidPx} ask=${callAskPx} (≈${callPremiumUsd}/張) delta=${callDelta} ${callIV} ${callVol}\n`;
      if (put) text += `  Put  instId=${put.instId} bid=${putBidPx} ask=${putAskPx} (≈${putPremiumUsd}/張) delta=${putDelta} ${putIV} ${putVol}\n`;
    }
    text += '\n';
  }

  text += `### 使用規則（必須遵守，違反將導致下單失敗）\n`;
  text += `1. instId: 必須從以上列表複製真實的 instId（如 BTC-USD-260220-67000-C），禁止自行編造\n`;
  text += `2. premiumBtc: 必須使用列表中的 askPx 值（如 0.0165），這是下單時的 px 參數\n`;
  text += `3. premiumUsd: = askPx × 0.01 × BTC現價 × contracts（必須精確計算，不可估算）\n`;
  text += `4. 禁止自行編造 instId 或權利金數字 — 違反此規則會導致 OKX 錯誤 51001\n`;
  text += `5. 選擇到期日時，優先選擇 2-7 天後到期的合約（短期）\n`;
  text += `6. ATM = 行權價接近現價（±2%），ITM = 價內（已有內在價值），OTM = 價外（純時間價值）\n`;
  text += `7. 優先選擇有流動性的合約：bidPx > 0 且 vol24h > 0 的合約優先，bid-ask spread 越小越好\n`;
  text += `8. 計算權利金成本時必須精確：例如 askPx=0.0015 × 0.01 × $63,000 × 5張 = $4.73，不可四捨五入為 $5 或 $9\n`;
  text += `9. OKX 對期權有動態限價（buyLmt），askPx 可能超出限價。執行引擎會自動將價格調整至限價範圍內，premiumUsd 可能因此略有變動\n`;
  text += `10. 避免選擇 askPx=0 或 bidPx=0 的合約 — 這些合約流動性不足，可能無法成交\n`;

  return text;
}

// ─── CLI ─────────────────────────────────────────────────────

if (process.argv[1]?.endsWith('okx-instruments.mjs')) {
  const HELP = `
okx-instruments.mjs — Fetch live BTC option chain & derivatives from OKX

Usage:
  node okx-instruments.mjs                    # Full JSON
  node okx-instruments.mjs --format prompt    # AI-prompt-friendly text
  node okx-instruments.mjs --help

Options:
  --format, -f   Output format: json (default) or prompt
  --price, -p    Current BTC price for prompt format (auto-fetched if omitted)
  --help, -h     Show this help
`.trim();

  let cliArgs;
  try {
    cliArgs = parseArgs({
      options: {
        format: { type: 'string', short: 'f', default: 'json' },
        price:  { type: 'string', short: 'p' },
        help:   { type: 'boolean', short: 'h', default: false },
      },
      strict: true,
    });
  } catch (err) {
    console.error(`Error: ${err.message}`);
    console.log(HELP);
    process.exit(1);
  }

  if (cliArgs.values.help) { console.log(HELP); process.exit(0); }

  try {
    const data = await getInstruments();

    if (cliArgs.values.format === 'prompt') {
      let price = parseFloat(cliArgs.values.price);
      if (!price) {
        // Auto-fetch current BTC price
        const ticker = await fetch('https://data-api.binance.vision/api/v3/ticker/24hr?symbol=BTCUSDT').then(r => r.json());
        price = parseFloat(ticker.lastPrice);
      }
      console.log(formatOptionChainForPrompt(data.optionChain, price));
    } else {
      console.log(JSON.stringify(data, null, 2));
    }
  } catch (err) {
    console.error(`Failed: ${err.message}`);
    process.exit(1);
  }
}
