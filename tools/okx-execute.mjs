#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════
// tools/okx-execute.mjs — Execute trading plan on OKX
// Source: api/okx-execute.js (846 lines)
// Converted from SSE HTTP handler → NDJSON CLI tool
//
// Usage:
//   node okx-execute.mjs --plan /path/to/plan.json --account demo
//   node okx-execute.mjs --help
//
// Output: NDJSON events to stdout
//   {event:"status", phase:"...", msg:"..."}
//   {event:"balance", availableUSDT:..., totalEquity:...}
//   {event:"step", stepIndex:0, status:"success", ...}
//   {event:"done", results:[...], summary:{...}}
//   {event:"error", msg:"..."}
//
// CRITICAL: All sizing uses plan.params (margin, leverage, entry)
// as the single source of truth. executionSteps[].size is display
// text only and is NEVER parsed for order sizing.
//
// ATOMIC EXECUTION: All steps are validated BEFORE any orders
// are placed. If any validation fails, the entire plan is aborted.
// ═══════════════════════════════════════════════════════════════

import { okxGet, okxPost, OKXError } from './okx-auth.mjs';
import { readFileSync } from 'fs';
import { parseArgs } from 'node:util';

const BALANCE_SAFETY_RATIO = 0.80;
const BTC_SWAP_CT_VAL = 0.01;

let _accountId = 'demo';

function get(path) { return okxGet(path, _accountId); }
function post(path, body) { return okxPost(path, body, _accountId); }

// Emit NDJSON event to stdout (replaces sseWrite)
function emit(event, data) {
  console.log(JSON.stringify({ event, ...data }));
}

// ─── Instrument & Mode Resolution ────────────────────────────

function resolveInstId(plan, step) {
  if (step.instId) return step.instId;
  if (step.type === 'option_buy' || step.type === 'option_sell') return step.optionInstId || null;
  if (step.type === 'grid_bot' || step.type === 'dca_bot') return step.botParams?.instId || 'BTC-USDT';

  const leverage = plan.params?.leverage || 1;
  return leverage > 1 ? 'BTC-USDT-SWAP' : 'BTC-USDT';
}

function resolveSide(plan, step) {
  if (step.side) return step.side;
  if (step.type === 'option_buy') return 'buy';
  if (step.type === 'option_sell') return 'sell';
  const dir = plan.direction || 'long';
  return (step.type === 'market' || step.type === 'limit' || step.type === 'dca')
    ? (dir === 'long' ? 'buy' : 'sell')
    : 'buy';
}

// ─── Size Calculation (params-based, never parses step.size) ──

function calcSwapSize(plan) {
  const margin = parseFloat(plan.params?.margin) || 100;
  const leverage = parseFloat(plan.params?.leverage) || 1;
  const price = parseFloat(plan.params?.entry) || 67000;
  const positionValueUsd = margin * leverage;
  const positionBtc = positionValueUsd / price;
  const contracts = Math.floor(positionBtc / BTC_SWAP_CT_VAL * 100) / 100;
  return Math.max(0.01, contracts);
}

// ─── Pre-Execution Validation ─────────────────────────────────

async function validateOptionInstId(instId) {
  try {
    const family = instId.split('-').slice(0, 2).join('-');
    const url = `/api/v5/public/instruments?instType=OPTION&instFamily=${family}&instId=${encodeURIComponent(instId)}`;
    const data = await get(url);
    const instruments = data.data || [];
    if (instruments.length === 0) return { valid: false, error: `期權合約 ${instId} 不存在` };
    if (instruments[0].state !== 'live') return { valid: false, error: `期權合約 ${instId} 狀態為 ${instruments[0].state}，不可交易` };
    return { valid: true, instrument: instruments[0] };
  } catch (err) {
    return { valid: false, error: `無法驗證期權合約 ${instId}: ${err.message}` };
  }
}

async function fetchPriceLimit(instId) {
  try {
    const data = await get(`/api/v5/public/price-limit?instId=${encodeURIComponent(instId)}`);
    const pl = data.data?.[0];
    if (!pl) return null;
    return { buyLmt: parseFloat(pl.buyLmt || '0'), sellLmt: parseFloat(pl.sellLmt || '0') };
  } catch {
    return null;
  }
}

async function findClosestOption(instId) {
  const match = instId.match(/^(BTC-USD)-(\d{6})-(\d+)-([CP])$/);
  if (!match) return null;

  const [, base, expiry, strikeStr, optType] = match;
  const targetStrike = parseInt(strikeStr);

  try {
    const url = `/api/v5/public/instruments?instType=OPTION&instFamily=${base}`;
    const data = await get(url);
    const instruments = (data.data || []).filter(i =>
      i.state === 'live' && i.optType === optType
    );

    const sameExpiry = instruments.filter(i => {
      const iExpiry = new Date(parseInt(i.expTime)).toISOString().replace(/-/g, '').slice(2, 8);
      return iExpiry === expiry;
    });

    const pool = sameExpiry.length > 0 ? sameExpiry : instruments;

    let closest = null;
    let minDiff = Infinity;
    for (const inst of pool) {
      const diff = Math.abs(parseFloat(inst.stk) - targetStrike);
      if (diff < minDiff) { minDiff = diff; closest = inst; }
    }

    return closest;
  } catch {
    return null;
  }
}

function resolveOptionInstId(step) {
  const strikeMatch = step.action?.match(/Strike\s*\$?([\d,]+)/i) || step.action?.match(/行權價\s*\$?([\d,]+)/);
  const expiryMatch = step.action?.match(/(\d{4}-\d{2}-\d{2})/) || step.action?.match(/到期[日]?\s*(\d{4}-\d{2}-\d{2})/);
  const isPut = step.action?.includes('Put') || step.action?.includes('看跌');

  if (strikeMatch && expiryMatch) {
    const strike = strikeMatch[1].replace(/,/g, '');
    const expiryFmt = expiryMatch[1].replace(/-/g, '').slice(2);
    const type = isPut ? 'P' : 'C';
    return `BTC-USD-${expiryFmt}-${strike}-${type}`;
  }
  return null;
}

async function validateAllSteps(plan) {
  const errors = [];
  const hasBotStep = plan.executionSteps.some(s => s.type === 'grid_bot' || s.type === 'dca_bot');
  const hasOptionStep = plan.executionSteps.some(s => s.type === 'option_buy' || s.type === 'option_sell');
  const skipTpSl = hasBotStep || hasOptionStep;

  for (let i = 0; i < plan.executionSteps.length; i++) {
    const step = plan.executionSteps[i];

    if (skipTpSl && (step.type === 'tp' || step.type === 'sl')) continue;

    if (step.type === 'option_buy' || step.type === 'option_sell') {
      const instId = step.instId || step.optionInstId || resolveOptionInstId(step);
      if (!instId) {
        errors.push({ stepIndex: i, type: step.type, error: '期權訂單缺少合約 ID (instId)。AI 必須從可交易期權列表中選擇真實合約。' });
        continue;
      }

      emit('status', { phase: 'validation', msg: `驗證期權合約 ${instId}...` });
      const validation = await validateOptionInstId(instId);

      if (!validation.valid) {
        const closest = await findClosestOption(instId);
        if (closest) {
          emit('status', { phase: 'validation', msg: `合約 ${instId} 不存在，自動替換為 ${closest.instId}` });
          step.instId = closest.instId;
          step._originalInstId = instId;

          const tickerData = await get(`/api/v5/market/ticker?instId=${encodeURIComponent(closest.instId)}`).catch(() => null);
          if (tickerData?.data?.[0]) {
            const ticker = tickerData.data[0];
            const realAskPx = parseFloat(ticker.askPx || '0');
            if (realAskPx > 0) {
              step.premiumBtc = realAskPx;
              step._premiumUpdated = true;
            }
          }
        } else {
          errors.push({ stepIndex: i, type: step.type, error: validation.error + '。未找到可替代的合約。' });
          continue;
        }
      }

      const px = step.premiumBtc || step.px;
      if (!px) {
        errors.push({ stepIndex: i, type: step.type, error: `期權訂單缺少權利金 (premiumBtc)。instId: ${instId}` });
        continue;
      }

      const resolvedInstId = step.instId || instId;
      const priceLimit = await fetchPriceLimit(resolvedInstId);
      if (priceLimit) {
        const pxNum = parseFloat(px);
        const isBuy = step.type === 'option_buy';
        if (isBuy && priceLimit.buyLmt > 0 && pxNum > priceLimit.buyLmt) {
          emit('status', { phase: 'validation', msg: `${resolvedInstId} 權利金 ${pxNum} 超出限價 ${priceLimit.buyLmt}，自動調整` });
          step.premiumBtc = priceLimit.buyLmt;
          step._priceClamped = true;
        } else if (!isBuy && priceLimit.sellLmt > 0 && pxNum < priceLimit.sellLmt) {
          emit('status', { phase: 'validation', msg: `${resolvedInstId} 權利金 ${pxNum} 低於最低賣價 ${priceLimit.sellLmt}，自動調整` });
          step.premiumBtc = priceLimit.sellLmt;
          step._priceClamped = true;
        }
      }
    }

    if (step.type === 'grid_bot' || step.type === 'dca_bot') {
      const gp = step.gridParams || step.botParams || {};
      const maxPx = parseFloat(gp.maxPx || 0);
      const minPx = parseFloat(gp.minPx || 0);
      if (maxPx > 0 && minPx > 0 && maxPx <= minPx) {
        errors.push({ stepIndex: i, type: step.type, error: '網格價格區間無效：上限必須大於下限' });
      }
    }
  }

  return errors;
}

// ─── Position Wait Loop ───────────────────────────────────────

async function waitForPosition(instId, maxRetries = 5, delayMs = 1500) {
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    await new Promise(r => setTimeout(r, delayMs));
    try {
      const posRes = await get('/api/v5/account/positions');
      const positions = posRes.data || [];
      const found = positions.find(p => p.instId === instId && parseFloat(p.pos) !== 0);
      if (found) return found;
    } catch {}
  }
  return null;
}

// ─── Order Placement ─────────────────────────────────────────

async function setLeverageIfNeeded(instId, leverage) {
  if (leverage <= 1) return;
  if (!instId.includes('SWAP') && !instId.match(/-\d{6}$/)) return;
  try {
    await post('/api/v5/account/set-leverage', {
      instId, lever: String(leverage), mgnMode: 'cross',
    });
  } catch (err) {
    if (String(err.code) === '59000' || err.message?.includes('already')) return;
    throw err;
  }
}

let _acctLevel = null;

async function detectAccountLevel() {
  if (_acctLevel !== null) return _acctLevel;
  try {
    const config = await get('/api/v5/account/config');
    _acctLevel = parseInt(config.data?.[0]?.acctLv || '1');
    process.stderr.write(`[OKX] Account level: ${_acctLevel}\n`);
  } catch {
    _acctLevel = 2;
  }
  return _acctLevel;
}

async function resolveTdMode(instId) {
  if (instId.includes('SWAP') || instId.match(/-\d{6}-/)) return 'cross';
  const level = await detectAccountLevel();
  return level >= 2 ? 'cross' : 'cash';
}

async function placeEntryOrder(plan, step) {
  const instId = resolveInstId(plan, step);
  const side = resolveSide(plan, step);
  const isSwap = instId.includes('SWAP');
  const isMarket = step.type === 'market';

  const orderBody = {
    instId,
    tdMode: await resolveTdMode(instId),
    side,
    ordType: isMarket ? 'market' : 'limit',
  };

  if (isSwap) {
    orderBody.sz = String(calcSwapSize(plan));
  } else {
    const margin = parseFloat(plan.params?.margin) || 100;
    const lev = parseFloat(plan.params?.leverage) || 1;
    const posValue = margin * lev;
    if (isMarket && side === 'buy') {
      orderBody.sz = String(Math.max(1, Math.round(posValue)));
      orderBody.tgtCcy = 'quote_ccy';
    } else {
      const price = parseFloat(plan.params?.entry) || 67000;
      orderBody.sz = String(Math.max(0.00001, parseFloat((posValue / price).toFixed(8))));
    }
  }

  if (!isMarket && step.price) {
    orderBody.px = String(step.price);
  }

  process.stderr.write('OKX placeEntryOrder: ' + JSON.stringify(orderBody) + '\n');
  return post('/api/v5/trade/order', orderBody);
}

async function getActualBtcBalance() {
  try {
    const bal = await get('/api/v5/account/balance');
    const details = bal.data?.[0]?.details || [];
    const btc = details.find(d => d.ccy === 'BTC');
    return parseFloat(btc?.availBal || '0');
  } catch {
    return 0;
  }
}

async function reverseSpotBuy(instId, btcAmount, reason) {
  if (btcAmount <= 0.00001) return null;
  process.stderr.write(`[ROLLBACK] Reversing spot buy: selling ${btcAmount} BTC because: ${reason}\n`);
  try {
    return await post('/api/v5/trade/order', {
      instId,
      tdMode: 'cash',
      side: 'sell',
      ordType: 'market',
      sz: String(btcAmount),
    });
  } catch (err) {
    process.stderr.write('[ROLLBACK] Failed to reverse spot buy: ' + err.message + '\n');
    return null;
  }
}

async function placeTpSlCombined(plan, tpStep, slStep, actualBtcSz) {
  const instId = resolveInstId(plan, { ...tpStep, type: 'market' });
  const side = plan.direction === 'long' ? 'sell' : 'buy';
  const isSwap = instId.includes('SWAP');

  let sz;
  if (isSwap) {
    sz = String(calcSwapSize(plan));
  } else if (actualBtcSz) {
    sz = String(actualBtcSz);
  } else {
    const margin = parseFloat(plan.params?.margin) || 100;
    const lev = parseFloat(plan.params?.leverage) || 1;
    const price = parseFloat(plan.params?.entry) || 67000;
    sz = String(Math.max(0.00001, parseFloat(((margin * lev) / price).toFixed(8))));
  }

  const body = {
    instId,
    tdMode: await resolveTdMode(instId),
    side,
    ordType: 'oco',
    sz,
  };

  if (tpStep?.price) {
    body.tpTriggerPx = String(tpStep.price);
    body.tpOrdPx = '-1';
    body.tpTriggerPxType = 'last';
  }
  if (slStep?.price) {
    body.slTriggerPx = String(slStep.price);
    body.slOrdPx = '-1';
    body.slTriggerPxType = 'last';
  }

  process.stderr.write('OKX placeTpSlCombined: ' + JSON.stringify(body) + '\n');
  return post('/api/v5/trade/order-algo', body);
}

async function placeTpSlOrder(plan, step, type, actualBtcSz) {
  const instId = resolveInstId(plan, { ...step, type: 'market' });
  const side = plan.direction === 'long' ? 'sell' : 'buy';
  const isSwap = instId.includes('SWAP');

  let sz;
  if (isSwap) {
    sz = String(calcSwapSize(plan));
  } else if (actualBtcSz) {
    sz = String(actualBtcSz);
  } else {
    const margin = parseFloat(plan.params?.margin) || 100;
    const lev = parseFloat(plan.params?.leverage) || 1;
    const price = parseFloat(plan.params?.entry) || 67000;
    sz = String(Math.max(0.00001, parseFloat(((margin * lev) / price).toFixed(8))));
  }

  const body = {
    instId,
    tdMode: await resolveTdMode(instId),
    side,
    ordType: 'conditional',
    sz,
  };

  if (type === 'tp') {
    body.tpTriggerPx = String(step.price);
    body.tpOrdPx = '-1';
    body.tpTriggerPxType = 'last';
  } else {
    body.slTriggerPx = String(step.price);
    body.slOrdPx = '-1';
    body.slTriggerPxType = 'last';
  }

  process.stderr.write(`OKX place${type.toUpperCase()}: ${JSON.stringify(body)}\n`);
  return post('/api/v5/trade/order-algo', body);
}

async function placeOptionOrder(plan, step) {
  const instId = step.instId || step.optionInstId || resolveOptionInstId(step);
  if (!instId) throw new Error('期權訂單缺少合約 ID (instId)。AI 必須從可交易期權列表中選擇真實合約。');

  const side = step.type === 'option_buy' ? 'buy' : 'sell';
  let px = parseFloat(step.premiumBtc || step.px || '0');
  if (!px) throw new Error(`期權訂單缺少權利金 (premiumBtc)。instId: ${instId}`);

  const priceLimit = await fetchPriceLimit(instId);
  if (priceLimit) {
    if (side === 'buy' && priceLimit.buyLmt > 0 && px > priceLimit.buyLmt) {
      process.stderr.write(`[OPTION] Price clamped: ${px} -> ${priceLimit.buyLmt} (buyLmt) for ${instId}\n`);
      px = priceLimit.buyLmt;
    } else if (side === 'sell' && priceLimit.sellLmt > 0 && px < priceLimit.sellLmt) {
      process.stderr.write(`[OPTION] Price clamped: ${px} -> ${priceLimit.sellLmt} (sellLmt) for ${instId}\n`);
      px = priceLimit.sellLmt;
    }
  }

  const orderBody = {
    instId,
    tdMode: 'isolated',
    side,
    ordType: 'limit',
    sz: String(step.contracts || 1),
    px: String(px),
  };

  process.stderr.write('OKX placeOptionOrder: ' + JSON.stringify(orderBody) + '\n');
  return post('/api/v5/trade/order', orderBody);
}

async function placeGridBot(plan, step) {
  const gp = step.gridParams || step.botParams || {};
  const margin = parseFloat(gp.investmentUsd || plan.params?.margin) || 100;
  const price = parseFloat(plan.params?.entry) || 67000;
  const maxPx = String(gp.maxPx || Math.round(price * 1.08));
  const minPx = String(gp.minPx || Math.round(price * 0.92));
  const gridNum = String(gp.gridNum || '10');

  try {
    const pending = await get('/api/v5/tradingBot/grid/orders-algo-pending?algoOrdType=grid');
    const existing = (pending.data || []).filter(g => g.instId === 'BTC-USDT');
    for (const g of existing) {
      process.stderr.write('Stopping existing grid bot: ' + g.algoId + '\n');
      await post('/api/v5/tradingBot/grid/stop-order-algo',
        [{ algoId: g.algoId, instId: g.instId, algoOrdType: 'grid', stopType: '2' }]);
    }
    if (existing.length > 0) {
      await new Promise(r => setTimeout(r, 1000));
    }
  } catch (e) {
    process.stderr.write('Grid cleanup warning: ' + e.message + '\n');
  }

  if (parseFloat(maxPx) <= parseFloat(minPx)) {
    throw new OKXError('網格價格區間無效：上限必須大於下限', 'INVALID_RANGE', null);
  }

  const body = {
    instId: 'BTC-USDT',
    algoOrdType: 'grid',
    maxPx,
    minPx,
    gridNum,
    runType: '1',
    quoteSz: String(Math.max(10, Math.round(margin))),
  };

  process.stderr.write('OKX placeGridBot: ' + JSON.stringify(body) + '\n');

  try {
    return await post('/api/v5/tradingBot/grid/order-algo', body);
  } catch (err) {
    throw new OKXError(
      `網格機器人啟動失敗: ${err.message}。建議：確保投資金額 ≥ $10 USDT，價格區間合理（上限 > 現價 > 下限），網格數量 ≤ 50`,
      err.code,
      err.raw
    );
  }
}

// ─── Main Execution ─────────────────────────────────────────

async function executePlan(plan) {
  _acctLevel = null;

  if (!plan || !plan.executionSteps || plan.executionSteps.length === 0) {
    emit('error', { msg: 'Invalid plan: missing executionSteps' });
    process.exit(1);
  }

  try {
    // ─── BALANCE CHECK ───
    emit('status', { phase: 'balance_check', msg: '檢查帳戶餘額...' });

    let balanceData;
    try {
      balanceData = await get('/api/v5/account/balance');
    } catch (err) {
      emit('error', { msg: `帳戶連接失敗: ${err.message}`, code: err.code });
      return;
    }

    const details = balanceData.data?.[0]?.details || [];
    const usdtBal = details.find(d => d.ccy === 'USDT');
    const availableUSDT = parseFloat(usdtBal?.availBal || '0');
    const totalEq = parseFloat(balanceData.data?.[0]?.totalEq || '0');

    emit('balance', {
      availableUSDT, totalEquity: totalEq,
      balances: details.filter(d => parseFloat(d.eq) > 0).map(d => ({
        ccy: d.ccy, available: parseFloat(d.availBal), equity: parseFloat(d.eq),
      })),
    });

    const planMargin = parseFloat(plan.params?.margin) || 0;
    const leverage = parseFloat(plan.params?.leverage) || 1;
    const maxAffordable = availableUSDT * BALANCE_SAFETY_RATIO;

    if (planMargin > 0 && planMargin > maxAffordable) {
      const maxAffordableMargin = Math.floor(maxAffordable);
      emit('insufficient_balance', {
        required: planMargin,
        available: availableUSDT,
        maxAffordable: maxAffordableMargin,
        currency: 'USDT',
        suggestion: `將保證金從 $${planMargin.toLocaleString()} 調整至 $${maxAffordableMargin.toLocaleString()} (帳戶可用 $${Math.floor(availableUSDT).toLocaleString()})`,
        scaleRatio: maxAffordableMargin / planMargin,
      });
      return;
    }

    if (planMargin > 0 && planMargin > availableUSDT * 0.5) {
      emit('balance_warning', {
        msg: `保證金 $${planMargin.toLocaleString()} 佔帳戶可用餘額 $${Math.floor(availableUSDT).toLocaleString()} 的 ${((planMargin / availableUSDT) * 100).toFixed(0)}%`,
      });
    }

    // ─── PRE-EXECUTION VALIDATION (ATOMIC GATE) ───
    emit('status', { phase: 'validation', msg: '驗證所有訂單參數...' });

    const validationErrors = await validateAllSteps(plan);

    if (validationErrors.length > 0) {
      const errorMsgs = validationErrors.map(e => `步驟 ${e.stepIndex + 1} (${e.type}): ${e.error}`);
      emit('validation_failed', {
        errors: validationErrors,
        msg: `計劃驗證失敗，以下問題需要修正：\n${errorMsgs.join('\n')}`,
        suggestion: '請返回修改計劃，確保所有期權合約 ID 正確且存在於 OKX 交易所。',
      });
      emit('done', {
        results: validationErrors.map(e => ({ stepIndex: e.stepIndex, type: e.type, status: 'failed', error: e.error })),
        summary: { total: plan.executionSteps.length, success: 0, failed: validationErrors.length, planName: plan.name, validationFailed: true },
      });
      return;
    }

    emit('status', { phase: 'validation', msg: '所有訂單參數驗證通過' });

    // ─── PRE-EXECUTION SETUP ───
    const planLeverage = parseFloat(plan.params?.leverage) || 1;
    const isBotPlan = plan.executionSteps.some(s => s.type === 'grid_bot' || s.type === 'dca_bot');
    if (planLeverage > 1 && !isBotPlan) {
      emit('status', { phase: 'setup', msg: `設置槓桿 ${planLeverage}x...` });
      const mainInstId = resolveInstId(plan, plan.executionSteps[0]);
      try {
        await setLeverageIfNeeded(mainInstId, planLeverage);
        emit('status', { phase: 'setup', msg: `槓桿已設置為 ${planLeverage}x` });
      } catch (err) {
        emit('step', { stepIndex: -1, status: 'warning', msg: `槓桿設置提示: ${err.message}` });
      }
    }

    // ─── EXECUTE STEPS ───
    emit('status', { phase: 'executing', msg: '開始執行交易計劃...' });

    const results = [];
    const hasBotStep = plan.executionSteps.some(s => s.type === 'grid_bot' || s.type === 'dca_bot');
    const hasOptionStep = plan.executionSteps.some(s => s.type === 'option_buy' || s.type === 'option_sell');
    const skipTpSl = hasBotStep || hasOptionStep;

    const tpStep = plan.executionSteps.find(s => s.type === 'tp');
    const slStep = plan.executionSteps.find(s => s.type === 'sl');
    const hasBothTpSl = tpStep && slStep && !skipTpSl;
    let tpSlPlaced = false;
    let entryPlaced = false;
    let actualBtcPurchased = 0;
    const isSpotPlan = !(plan.params?.leverage > 1) && !plan.executionSteps.some(s => s.type === 'grid_bot' || s.type === 'dca_bot' || s.type === 'option_buy' || s.type === 'option_sell');

    for (let i = 0; i < plan.executionSteps.length; i++) {
      const step = plan.executionSteps[i];

      if (skipTpSl && (step.type === 'tp' || step.type === 'sl')) {
        const reason = hasBotStep ? '機器人自動管理止盈止損' : '期權最大虧損 = 權利金，無需額外止損';
        results.push({ stepIndex: i, type: step.type, status: 'skipped', error: reason });
        emit('step', { stepIndex: i, status: 'success', msg: `${step.type === 'tp' ? '止盈' : '止損'}: ${reason}` });
        continue;
      }

      if (hasBothTpSl && (step.type === 'tp' || step.type === 'sl')) {
        if (tpSlPlaced) {
          results.push({ stepIndex: i, type: step.type, status: 'success' });
          continue;
        }

        if (entryPlaced) {
          const mainInstId = resolveInstId(plan, { type: 'market' });
          if (mainInstId.includes('SWAP')) {
            emit('status', { phase: 'executing', msg: '等待倉位確認...' });
            await waitForPosition(mainInstId, 5, 1500);
          }
        }

        emit('step', {
          stepIndex: i, status: 'executing',
          action: '設置止盈止損...', type: 'tp_sl',
        });

        const spotBtcSz = isSpotPlan && actualBtcPurchased > 0 ? parseFloat(actualBtcPurchased.toFixed(8)) : null;
        let tpSlSuccess = false;

        try {
          const result = await placeTpSlCombined(plan, tpStep, slStep, spotBtcSz);
          const algoId = result.data?.[0]?.algoId;
          tpSlPlaced = true;
          tpSlSuccess = true;

          const tpIdx = plan.executionSteps.indexOf(tpStep);
          const slIdx = plan.executionSteps.indexOf(slStep);
          results.push({ stepIndex: tpIdx, type: 'tp', algoId, status: 'success' });
          results.push({ stepIndex: slIdx, type: 'sl', algoId, status: 'success' });
          emit('step', { stepIndex: tpIdx, status: 'success', algoId, msg: `止盈 @ $${tpStep.price?.toLocaleString()} + 止損 @ $${slStep.price?.toLocaleString()} 已設置` });
        } catch (err) {
          try {
            emit('status', { phase: 'executing', msg: '嘗試分開設置止盈止損...' });
            const tpResult = await placeTpSlOrder(plan, tpStep, 'tp', spotBtcSz);
            results.push({ stepIndex: plan.executionSteps.indexOf(tpStep), type: 'tp', algoId: tpResult.data?.[0]?.algoId, status: 'success' });
            emit('step', { stepIndex: plan.executionSteps.indexOf(tpStep), status: 'success', msg: `止盈已設置 @ $${tpStep.price?.toLocaleString()}` });

            const slResult = await placeTpSlOrder(plan, slStep, 'sl', spotBtcSz);
            results.push({ stepIndex: plan.executionSteps.indexOf(slStep), type: 'sl', algoId: slResult.data?.[0]?.algoId, status: 'success' });
            emit('step', { stepIndex: plan.executionSteps.indexOf(slStep), status: 'success', msg: `止損已設置 @ $${slStep.price?.toLocaleString()}` });
            tpSlSuccess = true;
          } catch (fallbackErr) {
            const fbMsg = fallbackErr instanceof OKXError ? `OKX 錯誤 (${fallbackErr.code}): ${fallbackErr.message}` : fallbackErr.message;
            emit('step', { stepIndex: plan.executionSteps.indexOf(tpStep), status: 'failed', msg: `止盈止損設置失敗: ${fbMsg}` });
          }

          tpSlPlaced = true;
        }

        if (!tpSlSuccess && isSpotPlan && entryPlaced && actualBtcPurchased > 0) {
          emit('status', { phase: 'rollback', msg: '止盈止損設置失敗，正在撤銷入場訂單以保護您的資金...' });
          const mainInstId = resolveInstId(plan, { type: 'market' });
          const rollbackResult = await reverseSpotBuy(mainInstId, actualBtcPurchased, 'TP/SL placement failed');
          if (rollbackResult) {
            emit('step', { stepIndex: -1, status: 'info', msg: `已自動賣出 ${actualBtcPurchased.toFixed(8)} BTC 以撤銷入場` });
            results.push({ stepIndex: -1, type: 'rollback', status: 'success', error: '入場訂單已撤銷' });
          } else {
            emit('error', { msg: `警告：止盈止損失敗且無法自動撤銷入場。請手動在 OKX 賣出 BTC。` });
          }
          emit('error', { msg: '計劃執行失敗：無法設置止盈止損，已自動撤銷入場訂單。請檢查帳戶設置後重試。' });
          break;
        }
        continue;
      }

      emit('step', {
        stepIndex: i, status: 'executing',
        action: step.action, type: step.type, price: step.price,
      });

      try {
        let result;

        if (step.type === 'tp' || step.type === 'sl') {
          if (entryPlaced) {
            const mainInstId = resolveInstId(plan, { type: 'market' });
            if (mainInstId.includes('SWAP')) {
              emit('status', { phase: 'executing', msg: '等待倉位確認...' });
              await waitForPosition(mainInstId, 5, 1500);
            } else if (isSpotPlan && actualBtcPurchased <= 0) {
              await new Promise(r => setTimeout(r, 2000));
              actualBtcPurchased = await getActualBtcBalance();
            }
          }
          const spotBtcSz = isSpotPlan && actualBtcPurchased > 0 ? parseFloat(actualBtcPurchased.toFixed(8)) : null;
          result = await placeTpSlOrder(plan, step, step.type, spotBtcSz);
          const algoId = result.data?.[0]?.algoId;
          results.push({ stepIndex: i, type: step.type, algoId, status: 'success' });
          emit('step', { stepIndex: i, status: 'success', algoId, msg: `${step.type === 'tp' ? '止盈' : '止損'}訂單已設置 @ $${step.price?.toLocaleString()}` });

        } else if (step.type === 'option_buy' || step.type === 'option_sell') {
          result = await placeOptionOrder(plan, step);
          const ordId = result.data?.[0]?.ordId;
          results.push({ stepIndex: i, type: step.type, ordId, status: 'success' });
          emit('step', { stepIndex: i, status: 'success', ordId, msg: `${step.type === 'option_buy' ? '期權買入' : '期權賣出'}已提交` });

        } else if (step.type === 'grid_bot' || step.type === 'dca_bot') {
          result = await placeGridBot(plan, step);
          const algoId = result.data?.[0]?.algoId;
          results.push({ stepIndex: i, type: step.type, algoId, status: 'success' });
          emit('step', { stepIndex: i, status: 'success', algoId, msg: `${step.type === 'grid_bot' ? '網格' : 'DCA'}機器人已啟動` });

        } else if (step.type === 'market' || step.type === 'limit' || step.type === 'dca') {
          result = await placeEntryOrder(plan, step);
          const ordId = result.data?.[0]?.ordId;
          entryPlaced = true;
          results.push({ stepIndex: i, type: step.type, ordId, status: 'success' });
          const label = step.type === 'market' ? '市價單' : '限價單';
          emit('step', { stepIndex: i, status: 'success', ordId, msg: `${label}已提交 @ $${step.price?.toLocaleString() || '市價'}` });

          if (isSpotPlan && step.type === 'market') {
            await new Promise(r => setTimeout(r, 2000));
            actualBtcPurchased = await getActualBtcBalance();
            process.stderr.write(`[SPOT] BTC balance after buy: ${actualBtcPurchased}\n`);
          }

        } else {
          result = await placeEntryOrder(plan, step);
          const ordId = result.data?.[0]?.ordId;
          results.push({ stepIndex: i, type: step.type, ordId, status: 'success' });
          emit('step', { stepIndex: i, status: 'success', ordId, msg: `訂單已提交` });
        }

      } catch (err) {
        const errMsg = err instanceof OKXError
          ? `OKX 錯誤 (${err.code}): ${err.message}`
          : `執行失敗: ${err.message}`;

        results.push({ stepIndex: i, type: step.type, status: 'failed', error: errMsg });
        emit('step', { stepIndex: i, status: 'failed', msg: errMsg });
        emit('error', { msg: `步驟 ${i + 1} 失敗，中止整個計劃: ${errMsg}` });

        if (isSpotPlan && entryPlaced && actualBtcPurchased > 0) {
          emit('status', { phase: 'rollback', msg: '正在撤銷入場訂單以保護您的資金...' });
          const mainInstId = resolveInstId(plan, { type: 'market' });
          const rollbackResult = await reverseSpotBuy(mainInstId, actualBtcPurchased, 'Subsequent step failed');
          if (rollbackResult) {
            emit('step', { stepIndex: -1, status: 'info', msg: `已自動賣出 ${actualBtcPurchased.toFixed(8)} BTC 以撤銷入場` });
            results.push({ stepIndex: -1, type: 'rollback', status: 'success', error: '入場訂單已撤銷' });
          } else {
            emit('error', { msg: `警告：無法自動撤銷入場。請手動在 OKX 處理。` });
          }
        }

        break;
      }
    }

    // ─── POST-EXECUTION: fetch actual fill data ───
    try {
      await new Promise(r => setTimeout(r, 1000));
      const postBalance = await get('/api/v5/account/balance');
      const postUSDT = parseFloat(postBalance.data?.[0]?.details?.find(d => d.ccy === 'USDT')?.availBal || '0');
      const postTotalEq = parseFloat(postBalance.data?.[0]?.totalEq || '0');

      let fillData = null;
      const entryResult = results.find(r => (r.type === 'market' || r.type === 'limit') && r.ordId);
      if (entryResult?.ordId) {
        try {
          const instId = resolveInstId(plan, plan.executionSteps[0]);
          const orderDetail = await get(`/api/v5/trade/order?instId=${encodeURIComponent(instId)}&ordId=${entryResult.ordId}`);
          const od = orderDetail.data?.[0];
          if (od) {
            fillData = {
              fillSz: od.fillSz,
              fillPx: od.fillPx,
              avgPx: od.avgPx,
              fee: od.fee,
              feeCcy: od.feeCcy,
              accFillSz: od.accFillSz,
              state: od.state,
            };
            const fillPx = parseFloat(od.avgPx || od.fillPx || '0');
            const fillSz = parseFloat(od.accFillSz || od.fillSz || '0');
            const fee = parseFloat(od.fee || '0');
            const feeCcy = od.feeCcy || '';
            const isSpot = !instId.includes('SWAP');

            if (isSpot && fillPx > 0 && fillSz > 0) {
              const totalCost = fillPx * fillSz;
              const feeUsd = feeCcy === 'USDT' ? Math.abs(fee) : (feeCcy === 'BTC' ? Math.abs(fee) * fillPx : 0);
              fillData.totalCostUsd = totalCost;
              fillData.feeUsd = feeUsd;
              fillData.displayChange = -(totalCost + feeUsd);
            }
          }
        } catch (e) {
          process.stderr.write('Order detail fetch warning: ' + e.message + '\n');
        }
      }

      emit('balance_after', {
        availableUSDT: postUSDT,
        totalEquity: postTotalEq,
        change: fillData?.displayChange ?? (postUSDT - availableUSDT),
        fillData,
        plannedMargin: parseFloat(plan.params?.margin) || 0,
      });
    } catch {}

    // ─── DONE ───
    const successCount = results.filter(r => r.status === 'success').length;
    const failCount = results.filter(r => r.status === 'failed').length;

    emit('done', {
      results,
      summary: { total: plan.executionSteps.length, success: successCount, failed: failCount, planName: plan.name },
    });

  } catch (err) {
    emit('error', { msg: err.message, code: err.code });
  }
}

// ─── CLI ─────────────────────────────────────────────────────

const HELP = `
okx-execute.mjs — Execute a trading plan on OKX (NDJSON output)

Usage:
  node okx-execute.mjs --plan /path/to/plan.json --account demo
  echo '{"name":"test",...}' | node okx-execute.mjs --account demo

Options:
  --plan, -p     Path to plan JSON file (reads stdin if omitted)
  --account, -a  Account identifier (default: demo)
  --help, -h     Show this help

Output:
  NDJSON events to stdout:
    {event:"status", phase:"...", msg:"..."}
    {event:"balance", availableUSDT:..., ...}
    {event:"step", stepIndex:0, status:"success"|"failed", ...}
    {event:"done", results:[...], summary:{...}}
    {event:"error", msg:"..."}

  Debug info goes to stderr.
`.trim();

let args;
try {
  args = parseArgs({
    options: {
      plan:    { type: 'string', short: 'p' },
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

if (args.values.help) { console.log(HELP); process.exit(0); }

_accountId = args.values.account || 'demo';

try {
  let plan;

  if (args.values.plan) {
    const raw = readFileSync(args.values.plan, 'utf-8');
    plan = JSON.parse(raw);
  } else {
    // Read from stdin
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf-8');
    plan = JSON.parse(raw);
  }

  await executePlan(plan);
} catch (err) {
  emit('error', { msg: `Failed to load plan: ${err.message}` });
  process.exit(1);
}
