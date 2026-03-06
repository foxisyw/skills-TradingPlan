#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════
// tools/okx-account.mjs — Fetch OKX account balance, positions, config
// Source: api/okx-account.js
//
// Usage:
//   node okx-account.mjs --account demo
//   node okx-account.mjs --account live
//   node okx-account.mjs --help
// ═══════════════════════════════════════════════════════════════

import { okxGet } from './okx-auth.mjs';
import { parseArgs } from 'node:util';

const HELP = `
okx-account.mjs — Fetch OKX account balance, positions & config

Usage:
  node okx-account.mjs --account <demo|live>

Options:
  --account, -a   Account identifier (default: demo)
  --help, -h      Show this help

Output:
  JSON with: accountId, totalEquityUsd, availableUSDT, balances,
  positions, accountConfig, maxTradeSize
`.trim();

let args;
try {
  args = parseArgs({
    options: {
      account: { type: 'string', short: 'a', default: 'demo' },
      help:    { type: 'boolean', short: 'h', default: false },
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

const accountId = args.values.account;

async function fetchAccountInfo(acctId) {
  const [balanceRes, positionsRes, configRes, maxSpot, maxSwap] = await Promise.all([
    okxGet('/api/v5/account/balance', acctId),
    okxGet('/api/v5/account/positions', acctId),
    okxGet('/api/v5/account/config', acctId),
    okxGet('/api/v5/account/max-size?instId=BTC-USDT&tdMode=cross', acctId).catch(() => null),
    okxGet('/api/v5/account/max-size?instId=BTC-USDT-SWAP&tdMode=cross', acctId).catch(() => null),
  ]);

  const balanceData = balanceRes.data?.[0] || {};
  const totalEquityUsd = balanceData.totalEq || '0';
  const details = balanceData.details || [];
  const usdtDetail = details.find(d => d.ccy === 'USDT') || {};
  const availableUSDT = usdtDetail.availBal || '0';

  const balances = details
    .filter(d => parseFloat(d.eq || 0) > 0)
    .map(d => ({
      currency: d.ccy,
      equity: d.eq,
      available: d.availBal,
      frozen: d.frozenBal,
      usdValue: d.eqUsd,
    }));

  const positions = (positionsRes.data || []).map(p => ({
    instId: p.instId,
    instType: p.instType,
    posSide: p.posSide,
    pos: p.pos,
    avgPx: p.avgPx,
    upl: p.upl,
    lever: p.lever,
    liqPx: p.liqPx,
    mgnMode: p.mgnMode,
    notionalUsd: p.notionalUsd,
  }));

  const cfgRaw = configRes.data?.[0] || {};
  const accountConfig = {
    acctLv: cfgRaw.acctLv,
    posMode: cfgRaw.posMode,
    uid: cfgRaw.uid,
    mainUid: cfgRaw.mainUid,
    label: cfgRaw.label,
  };

  return {
    accountId: acctId,
    totalEquityUsd,
    availableUSDT,
    balances,
    positions,
    accountConfig,
    maxTradeSize: {
      spot: maxSpot?.data?.[0] || null,
      swap: maxSwap?.data?.[0] || null,
    },
  };
}

try {
  const result = await fetchAccountInfo(accountId);
  console.log(JSON.stringify(result, null, 2));
} catch (err) {
  console.error(`Failed to fetch account info: ${err.message}`);
  process.exit(1);
}
