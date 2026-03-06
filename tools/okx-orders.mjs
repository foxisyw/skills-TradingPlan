#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════
// tools/okx-orders.mjs — List, cancel, or cancel-algo OKX orders
// Source: api/okx-orders.js
//
// Usage:
//   node okx-orders.mjs --action list --instType SPOT --account demo
//   node okx-orders.mjs --action cancel --ordId abc123 --instId BTC-USDT --account demo
//   node okx-orders.mjs --action cancel_algo --algoId def456 --instId BTC-USDT --account demo
//   node okx-orders.mjs --help
// ═══════════════════════════════════════════════════════════════

import { okxGet, okxPost } from './okx-auth.mjs';
import { parseArgs } from 'node:util';

const HELP = `
okx-orders.mjs — List or cancel OKX orders

Usage:
  node okx-orders.mjs --action <list|cancel|cancel_algo> [options] --account <id>

Actions:
  list          List pending orders (regular + algo).
                Requires: --instType <SPOT|MARGIN|SWAP|FUTURES|OPTION>
  cancel        Cancel a regular order.
                Requires: --ordId <orderId> --instId <instrument>
  cancel_algo   Cancel an algo/conditional order.
                Requires: --algoId <algoOrderId> --instId <instrument>

Options:
  --account, -a   Account identifier (default: demo)
  --help, -h      Show this help
`.trim();

let args;
try {
  args = parseArgs({
    options: {
      action:   { type: 'string' },
      instType: { type: 'string' },
      instId:   { type: 'string' },
      ordId:    { type: 'string' },
      algoId:   { type: 'string' },
      account:  { type: 'string', short: 'a', default: 'demo' },
      help:     { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });
} catch (err) {
  console.error(`Error: ${err.message}`);
  console.log(HELP);
  process.exit(1);
}

if (args.values.help) { console.log(HELP); process.exit(0); }

const { action, instType, instId, ordId, algoId, account: accountId } = args.values;

if (!action) {
  console.error('Error: --action is required.');
  process.exit(1);
}

try {
  let output;

  switch (action) {
    case 'list': {
      if (!instType) { console.error('Error: --instType required for list'); process.exit(1); }
      const [regular, algo] = await Promise.all([
        okxGet(`/api/v5/trade/orders-pending?instType=${instType}`, accountId),
        okxGet(`/api/v5/trade/orders-algo-pending?ordType=conditional&instType=${instType}`, accountId),
      ]);
      output = {
        accountId, instType,
        regularOrders: regular.data || [],
        algoOrders: algo.data || [],
        totalRegular: (regular.data || []).length,
        totalAlgo: (algo.data || []).length,
      };
      break;
    }
    case 'cancel': {
      if (!instId || !ordId) { console.error('Error: --instId and --ordId required'); process.exit(1); }
      const result = await okxPost('/api/v5/trade/cancel-order', { instId, ordId }, accountId);
      output = { accountId, action: 'cancel', instId, ordId, result: result.data || [] };
      break;
    }
    case 'cancel_algo': {
      if (!instId || !algoId) { console.error('Error: --instId and --algoId required'); process.exit(1); }
      const result = await okxPost('/api/v5/trade/cancel-algos', [{ algoId, instId }], accountId);
      output = { accountId, action: 'cancel_algo', instId, algoId, result: result.data || [] };
      break;
    }
    default:
      console.error(`Unknown action: ${action}`);
      process.exit(1);
  }

  console.log(JSON.stringify(output, null, 2));
} catch (err) {
  console.error(`Failed: ${err.message}`);
  process.exit(1);
}
