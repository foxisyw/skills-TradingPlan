#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════
// tools/validate-plan.mjs — Recalculate P&L to prevent AI hallucination
// Source: api/chat.js validatePlan() + validateStrategies()
//
// Usage:
//   node validate-plan.mjs --plan /path/to/plan.json
//   echo '{"name":"test",...}' | node validate-plan.mjs
//   node validate-plan.mjs --help
//
// Output: Corrected plan JSON to stdout
// ═══════════════════════════════════════════════════════════════

import { readFileSync } from 'fs';
import { parseArgs } from 'node:util';

// ─── Plan Validation Agent ────────────────────────────────────
// Recalculates risk/reward, maxProfit, maxLoss from params to
// prevent AI hallucination. Overrides incorrect AI values.

function addRiskRewardWarning(plan, rrRatio) {
  if (!plan.risk) plan.risk = {};
  if (isNaN(rrRatio) || rrRatio <= 0) return;

  if (rrRatio < 1.0) {
    const warnMsg = `⚠️ 風險回報比僅 1:${rrRatio.toFixed(1)}，遠低於建議值 1:1.5。最大虧損 (${plan.risk.maxLoss}) 大於最大收益 (${plan.risk.maxProfit})，長期執行此策略的期望值 (EV) 為負。建議調整止盈目標或縮小止損範圍以改善風險回報比。`;
    plan.risk.warning = warnMsg;
    plan.risk.lowRR = true;
  } else if (rrRatio < 1.5) {
    const warnMsg = `⚠️ 風險回報比 1:${rrRatio.toFixed(1)}，低於建議最低值 1:1.5。此策略需要較高勝率才能長期獲利。請確認您對方向判斷的信心足夠。`;
    plan.risk.warning = plan.risk.warning ? plan.risk.warning + '\n' + warnMsg : warnMsg;
    plan.risk.lowRR = true;
  }
}

export function validatePlan(plan) {
  if (!plan) return plan;

  const p = plan.params || plan;
  const entry = parseFloat(p.entry) || 0;
  const tp = parseFloat(p.tp) || 0;
  const sl = parseFloat(p.sl) || 0;
  const leverage = parseFloat(p.leverage || p.lev) || 1;
  const margin = parseFloat(p.margin || p.mar) || 0;

  if (!entry || !tp || !sl || !margin) return plan;

  const hasOption = plan.executionSteps?.some(s => s.type === 'option_buy' || s.type === 'option_sell');
  const hasBot = plan.executionSteps?.some(s => s.type === 'grid_bot' || s.type === 'dca_bot');

  if (hasBot) return plan;

  if (!plan.risk || typeof plan.risk === 'string') {
    const origRiskText = typeof plan.risk === 'string' ? plan.risk : '';
    plan._riskText = origRiskText;
    plan.risk = { warning: origRiskText };
  } else if (typeof plan.risk === 'object' && !plan._riskText) {
    plan._riskText = plan.risk.warning || '';
  }

  if (hasOption) {
    try {
      const CT_MULT = 0.01;
      const optSteps = plan.executionSteps.filter(s => s.type === 'option_buy' || s.type === 'option_sell');
      if (optSteps.length === 0) return plan;

      const legs = optSteps.map(s => {
        const isBuy = s.type === 'option_buy';
        const isCall = /call|看漲|漲|C$/i.test(s.action || '') || s.optType === 'C';
        const strike = parseFloat(s.price) || 0;
        const contracts = parseInt(s.contracts) || 1;
        let premUsd = parseFloat(s.premiumUsd) || 0;
        if (premUsd <= 0 && s.premiumBtc && entry) {
          premUsd = parseFloat(s.premiumBtc) * CT_MULT * entry * contracts;
        }
        if (premUsd <= 0) premUsd = margin > 0 ? margin / optSteps.length : 50;
        return { isBuy, isCall, strike, contracts, premUsd };
      });

      const totalPremiumUsd = legs.reduce((sum, l) => sum + l.premUsd, 0);
      const allBuys = legs.every(l => l.isBuy);

      const strikesArr = legs.map(l => l.strike).filter(s => s > 0);
      if (strikesArr.length === 0) return plan;

      const calcPayoff = (btcPrice) => {
        let total = 0;
        for (const leg of legs) {
          const rawIntrinsic = leg.isCall ? Math.max(0, btcPrice - leg.strike) : Math.max(0, leg.strike - btcPrice);
          const intrinsicUsd = rawIntrinsic * CT_MULT * leg.contracts;
          total += leg.isBuy ? (intrinsicUsd - leg.premUsd) : (leg.premUsd - intrinsicUsd);
        }
        return total;
      };

      const calcMaxLoss = allBuys ? -totalPremiumUsd : calcPayoff(0);

      const maxStrike = Math.max(...strikesArr);
      const step = maxStrike * 0.01;
      let calcMaxProfit = 0;
      if (step > 0 && maxStrike > 0) {
        for (let px = maxStrike * 0.5; px <= maxStrike * 2.5; px += step) {
          calcMaxProfit = Math.max(calcMaxProfit, calcPayoff(px));
        }
      }

      const fmtPL = (v) => Math.abs(v) >= 100 ? Math.abs(v).toFixed(0) : Math.abs(v).toFixed(2);

      plan.risk.maxLoss = `-$${fmtPL(calcMaxLoss)}`;
      plan.risk.maxProfit = calcMaxProfit > 1e6 ? '無限（理論上）' : `+$${fmtPL(calcMaxProfit)}`;

      if (Math.abs(calcMaxLoss) > 0 && calcMaxProfit > 0 && calcMaxProfit < 1e6) {
        const rr = (calcMaxProfit / Math.abs(calcMaxLoss)).toFixed(1);
        plan.risk.riskReward = `1:${rr}`;
        addRiskRewardWarning(plan, parseFloat(rr));
      }

      if (plan.payoffData) {
        plan.payoffData.maxLoss = calcMaxLoss;
        plan.payoffData.maxProfit = calcMaxProfit;
      }

      process.stderr.write(`[validatePlan:option] totalPremium=$${totalPremiumUsd.toFixed(2)}, maxLoss=$${Math.abs(calcMaxLoss).toFixed(2)}, maxProfit=$${calcMaxProfit.toFixed(2)}\n`);
    } catch (e) {
      process.stderr.write(`[validatePlan:option] Error: ${e.message}\n`);
    }
    return plan;
  }

  // Standard spot/swap plan
  const isLong = plan.direction === 'long' || entry < tp;

  let calcMaxProfit, calcMaxLoss;
  if (isLong) {
    calcMaxProfit = ((tp - entry) / entry) * leverage * margin;
    calcMaxLoss = ((entry - sl) / entry) * leverage * margin;
  } else {
    calcMaxProfit = ((entry - tp) / entry) * leverage * margin;
    calcMaxLoss = ((sl - entry) / entry) * leverage * margin;
  }

  calcMaxProfit = Math.abs(calcMaxProfit);
  calcMaxLoss = Math.abs(calcMaxLoss);

  const fmtPL = (v) => v >= 100 ? v.toFixed(0) : v >= 1 ? v.toFixed(2) : v.toFixed(2);

  const calcRR = calcMaxLoss > 0 ? (calcMaxProfit / calcMaxLoss).toFixed(1) : '0';

  process.stderr.write(`[validatePlan] Calculated: maxProfit=+$${fmtPL(calcMaxProfit)}, maxLoss=-$${fmtPL(calcMaxLoss)}, RR=1:${calcRR}\n`);

  plan.risk.maxProfit = `+$${fmtPL(calcMaxProfit)}`;
  plan.risk.maxLoss = `-$${fmtPL(calcMaxLoss)}`;
  plan.risk.riskReward = `1:${calcRR}`;

  const profitPct = ((calcMaxProfit / margin) * 100).toFixed(1);
  const lossPct = ((calcMaxLoss / margin) * 100).toFixed(1);

  if ('reward' in plan) {
    plan.reward = `+$${fmtPL(calcMaxProfit)} (${profitPct}%，以 $${Math.round(margin).toLocaleString()} 保證金${leverage > 1 ? ` ${leverage}x 槓桿` : ''}計算)`;
  }
  if ('riskSub' in plan || 'riskWarning' in plan) {
    plan.riskWarning = `-$${fmtPL(calcMaxLoss)} (${lossPct}% 風險，止損觸發最大虧損)`;
  }

  addRiskRewardWarning(plan, parseFloat(calcRR));

  return plan;
}

export function validateStrategies(data) {
  if (!data) return data;
  if (data.strategies && Array.isArray(data.strategies)) {
    data.strategies = data.strategies.map(s => validatePlan(s));
  }
  if (data.plan) {
    data.plan = validatePlan(data.plan);
  }
  return data;
}

// ─── CLI ─────────────────────────────────────────────────────

const HELP = `
validate-plan.mjs — Recalculate P&L to catch AI hallucination

Usage:
  node validate-plan.mjs --plan /path/to/plan.json
  echo '{"strategies":[...]}' | node validate-plan.mjs

Options:
  --plan, -p    Path to plan JSON file (reads stdin if omitted)
  --help, -h    Show this help

Output:
  Corrected plan JSON to stdout (risk.maxProfit, risk.maxLoss,
  risk.riskReward recalculated from params)
`.trim();

if (process.argv[1]?.endsWith('validate-plan.mjs')) {
  let args;
  try {
    args = parseArgs({
      options: {
        plan: { type: 'string', short: 'p' },
        help: { type: 'boolean', short: 'h', default: false },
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
    let raw;
    if (args.values.plan) {
      raw = readFileSync(args.values.plan, 'utf-8');
    } else {
      const chunks = [];
      for await (const chunk of process.stdin) chunks.push(chunk);
      raw = Buffer.concat(chunks).toString('utf-8');
    }

    const data = JSON.parse(raw);
    const result = validateStrategies(data) || validatePlan(data);
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    console.error(`Failed: ${err.message}`);
    process.exit(1);
  }
}
