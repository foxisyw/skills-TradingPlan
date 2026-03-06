#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════
// tools/market-data.mjs — Fetch live market data from Binance
// Combines logic from api/chat.js getMarketData() + api/price.js
// No auth needed — public API only
//
// Usage:
//   node market-data.mjs --symbol BTCUSDT
//   node market-data.mjs --symbol ETHUSDT --interval 1h --limit 50
//   node market-data.mjs --help
//
// Exports (for programmatic use):
//   getMarketData(symbol, interval, limit)
// ═══════════════════════════════════════════════════════════════

import { parseArgs } from 'node:util';

const BINANCE_API = 'https://data-api.binance.vision';

// ─── EMA calculation ─────────────────────────────────────────

function calcEMA(closes, period) {
  const k = 2 / (period + 1);
  const result = [closes[0]];
  for (let i = 1; i < closes.length; i++) {
    result.push(closes[i] * k + result[i - 1] * (1 - k));
  }
  return result;
}

// ─── RSI calculation ─────────────────────────────────────────

function calcRSI(closes, period = 14) {
  if (closes.length < period + 1) return null;
  let gains = 0, losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gains += diff;
    else losses -= diff;
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  return 100 - (100 / (1 + avgGain / avgLoss));
}

// ─── ATR calculation ─────────────────────────────────────────

function calcATR(candles, period = 14) {
  if (candles.length < period + 1) return null;
  let sum = 0;
  for (let i = candles.length - period; i < candles.length; i++) {
    const tr = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
    );
    sum += tr;
  }
  return sum / period;
}

// ─── Main data fetcher ───────────────────────────────────────

export async function getMarketData(symbol = 'BTCUSDT', interval = '4h', limit = 30) {
  const [klines, ticker, funding] = await Promise.all([
    fetch(`${BINANCE_API}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`)
      .then(r => r.json()),
    fetch(`${BINANCE_API}/api/v3/ticker/24hr?symbol=${symbol}`)
      .then(r => r.json()),
    fetch(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${symbol}`)
      .then(r => r.json())
      .catch(() => null),
  ]);

  if (!Array.isArray(klines)) {
    throw new Error(`Binance returned non-array klines: ${JSON.stringify(klines)}`);
  }

  const candles = klines.map(k => ({
    time: k[0],
    open: +k[1],
    high: +k[2],
    low: +k[3],
    close: +k[4],
    volume: +k[5],
  }));

  const closes = candles.map(c => c.close);
  const ema7 = calcEMA(closes, 7);
  const ema25 = calcEMA(closes, 25);
  const ema50 = calcEMA(closes, 50);
  const rsi = calcRSI(closes, 14);
  const atr = calcATR(candles, 14);

  const currentPrice = +ticker.lastPrice;
  const priceChange24h = +ticker.priceChangePercent;

  return {
    symbol,
    interval,
    currentPrice,
    priceChange24h: priceChange24h.toFixed(2) + '%',
    high24h: +ticker.highPrice,
    low24h: +ticker.lowPrice,
    volume24h: (+ticker.quoteVolume / 1e6).toFixed(1) + 'M',
    ema7: ema7[ema7.length - 1].toFixed(1),
    ema25: ema25[ema25.length - 1].toFixed(1),
    ema50: ema50.length > 0 ? ema50[ema50.length - 1].toFixed(1) : 'N/A',
    rsi: rsi !== null ? rsi.toFixed(1) : 'N/A',
    atr: atr !== null ? atr.toFixed(1) : 'N/A',
    fundingRate: funding?.lastFundingRate
      ? (parseFloat(funding.lastFundingRate) * 100).toFixed(4) + '%'
      : 'N/A',
    trendSignal: ema7[ema7.length - 1] > ema25[ema25.length - 1] ? 'bullish' : 'bearish',
    candles: candles.slice(-10),
    timestamp: Date.now(),
  };
}

// ─── CLI ─────────────────────────────────────────────────────

const HELP = `
market-data.mjs — Fetch live BTC/crypto market data from Binance

Usage:
  node market-data.mjs --symbol BTCUSDT
  node market-data.mjs --symbol ETHUSDT --interval 1h --limit 50

Options:
  --symbol, -s    Trading pair (default: BTCUSDT)
  --interval, -i  Candle interval: 1m,5m,15m,1h,4h,1d (default: 4h)
  --limit, -l     Number of candles (default: 30)
  --help, -h      Show this help

Output:
  JSON with: currentPrice, priceChange24h, ema7, ema25, rsi, atr,
  fundingRate, trendSignal, candles (last 10)
`.trim();

if (process.argv[1]?.endsWith('market-data.mjs')) {
  let args;
  try {
    args = parseArgs({
      options: {
        symbol:   { type: 'string', short: 's', default: 'BTCUSDT' },
        interval: { type: 'string', short: 'i', default: '4h' },
        limit:    { type: 'string', short: 'l', default: '30' },
        help:     { type: 'boolean', short: 'h', default: false },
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

  try {
    const data = await getMarketData(
      args.values.symbol,
      args.values.interval,
      parseInt(args.values.limit) || 30,
    );
    console.log(JSON.stringify(data, null, 2));
  } catch (err) {
    console.error(`Failed to fetch market data: ${err.message}`);
    process.exit(1);
  }
}
