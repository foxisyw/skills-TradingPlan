#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════
// tools/market-signals.mjs — Fetch market signals from OKX Rubik API
//
// Data not available through OKX MCP: L/S ratio, OI+Volume history,
// top trader L/S ratio, taker buy/sell volume.
//
// Usage:
//   node market-signals.mjs --symbol BTC
//   node market-signals.mjs --symbol ETH --format text
//   node market-signals.mjs --help
//
// Output: JSON with signal values and interpretations
// ═══════════════════════════════════════════════════════════════

import { parseArgs } from 'node:util';

const OKX_BASE = 'https://www.okx.com';

async function fetchJSON(path) {
  const url = `${OKX_BASE}${path}`;
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
  });
  if (!res.ok) throw new Error(`OKX API ${res.status}: ${url}`);
  const json = await res.json();
  if (json.code !== '0') throw new Error(`OKX error ${json.code}: ${json.msg}`);
  return json.data;
}

function interpretLS(ratio) {
  const r = parseFloat(ratio);
  if (r > 1.5) return 'extremely_long';
  if (r > 1.1) return 'slightly_long';
  if (r > 0.9) return 'neutral';
  if (r > 0.5) return 'slightly_short';
  return 'extremely_short';
}

async function getLongShortRatio(symbol, period = '5m') {
  try {
    const data = await fetchJSON(
      `/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy=${symbol}&period=${period}`
    );
    if (!data || data.length === 0) return null;
    const latest = data[0];
    return {
      value: parseFloat(latest[1]),
      timestamp: parseInt(latest[0]),
      period,
      interpretation: interpretLS(latest[1]),
    };
  } catch (e) {
    process.stderr.write(`[market-signals] L/S ratio error: ${e.message}\n`);
    return null;
  }
}

async function getTopTraderLSRatio(symbol, period = '5m') {
  try {
    const data = await fetchJSON(
      `/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy=${symbol}&period=${period}&type=1`
    );
    if (!data || data.length === 0) return null;
    const latest = data[0];
    return {
      value: parseFloat(latest[1]),
      timestamp: parseInt(latest[0]),
      period,
    };
  } catch (e) {
    process.stderr.write(`[market-signals] Top trader L/S error: ${e.message}\n`);
    return null;
  }
}

async function getOIVolumeHistory(symbol, period = '5m') {
  try {
    const data = await fetchJSON(
      `/api/v5/rubik/stat/contracts/open-interest-volume?ccy=${symbol}&period=${period}`
    );
    if (!data || data.length === 0) return [];
    return data.slice(0, 10).map(d => ({
      ts: parseInt(d[0]),
      oi: d[1],
      vol: d[2],
    }));
  } catch (e) {
    process.stderr.write(`[market-signals] OI/Volume error: ${e.message}\n`);
    return [];
  }
}

async function getTakerVolume(symbol, period = '5m') {
  try {
    const data = await fetchJSON(
      `/api/v5/rubik/stat/taker-volume?ccy=${symbol}&period=${period}&instType=CONTRACTS`
    );
    if (!data || data.length === 0) return null;
    const latest = data[0];
    const buyVol = parseFloat(latest[1]);
    const sellVol = parseFloat(latest[2]);
    const total = buyVol + sellVol;
    return {
      buyVolume: buyVol,
      sellVolume: sellVol,
      buyRatio: total > 0 ? +(buyVol / total).toFixed(4) : 0.5,
      sellRatio: total > 0 ? +(sellVol / total).toFixed(4) : 0.5,
      timestamp: parseInt(latest[0]),
    };
  } catch (e) {
    process.stderr.write(`[market-signals] Taker volume error: ${e.message}\n`);
    return null;
  }
}

function formatText(result) {
  const lines = [];
  lines.push(`=== ${result.symbol} Market Signals ===`);
  lines.push(`Timestamp: ${new Date(result.timestamp).toISOString()}`);
  lines.push('');

  if (result.lsRatio) {
    lines.push(`L/S Ratio: ${result.lsRatio.value} (${result.lsRatio.interpretation})`);
  }
  if (result.topTraderLSRatio) {
    lines.push(`Top Trader L/S: ${result.topTraderLSRatio.value}`);
  }
  if (result.takerVolume) {
    lines.push(`Taker Buy/Sell: ${(result.takerVolume.buyRatio * 100).toFixed(1)}% / ${(result.takerVolume.sellRatio * 100).toFixed(1)}%`);
  }
  if (result.oiVolumeHistory.length > 0) {
    lines.push(`OI History (latest ${result.oiVolumeHistory.length} points): available`);
  }

  return lines.join('\n');
}

// ─── CLI ─────────────────────────────────────────────────────

const HELP = `
market-signals.mjs — Fetch market signals from OKX Rubik API

Usage:
  node market-signals.mjs --symbol BTC
  node market-signals.mjs --symbol ETH --format text

Options:
  --symbol, -s   Crypto symbol (e.g. BTC, ETH, SOL)
  --format, -f   Output format: json (default) or text
  --help, -h     Show this help

Output (JSON):
  lsRatio, topTraderLSRatio, oiVolumeHistory, takerVolume

Data Source: OKX Rubik API (public, no auth required)
`.trim();

let args;
try {
  args = parseArgs({
    options: {
      symbol: { type: 'string', short: 's' },
      format: { type: 'string', short: 'f', default: 'json' },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });
} catch (err) {
  console.error(`Error: ${err.message}`);
  console.log(HELP);
  process.exit(1);
}

if (args.values.help) {
  console.log(HELP);
  process.exit(0);
}

if (!args.values.symbol) {
  console.error('Error: --symbol is required');
  console.log(HELP);
  process.exit(1);
}

const symbol = args.values.symbol.toUpperCase();
const format = args.values.format || 'json';

try {
  const [lsRatio, topTraderLSRatio, oiVolumeHistory, takerVolume] = await Promise.all([
    getLongShortRatio(symbol),
    getTopTraderLSRatio(symbol),
    getOIVolumeHistory(symbol),
    getTakerVolume(symbol),
  ]);

  const result = {
    symbol,
    timestamp: Date.now(),
    lsRatio,
    topTraderLSRatio,
    oiVolumeHistory,
    takerVolume,
  };

  if (format === 'text') {
    console.log(formatText(result));
  } else {
    console.log(JSON.stringify(result, null, 2));
  }
} catch (err) {
  console.error(`Failed: ${err.message}`);
  process.exit(1);
}
