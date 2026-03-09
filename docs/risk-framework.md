# 風險管理框架

> **MANDATORY**: 生成計劃前必須閱讀本文件，確保符合風控規則。

---

## 硬性規則（不可違反）

| 規則 | 限制 | 執行方式 |
|------|------|----------|
| 單筆交易風險 | ≤ 帳戶資金的 **2%** | 阻止計劃生成 |
| 單一持倉 | ≤ 總資金的 **30%** | 阻止計劃生成 |
| 最大槓桿 BTC/ETH | **20x** | 上限封頂 |
| 最大槓桿 其他幣種 | **10x** | 上限封頂 |
| 止損距離 | **1% - 5%** | 超出範圍時警告 |
| 風險回報比 | ≥ **1.5** 建議 | 低於時警告，仍可生成 |
| 餘額安全比 | 保證金 ≤ 可用 × **0.80** | 阻止執行 |

---

## 可調參數（用戶可透過對話調整）

| 參數 | 預設 | 範圍 | 用戶如何調整 |
|------|------|------|-------------|
| 單筆風險 | 2% | 0.5% - 5% | "我能接受 5% 風險" |
| 最大持倉比 | 30% | 10% - 50% | "可以用一半資金" |
| 最大槓桿 | 按幣種上限 | 只能降低 | "最高 5 倍槓桿" |
| 信號權重 | 見 signal-guide.md | 0-1 | "我更看重 funding rate" |

---

## P&L 計算公式

### 現貨 / 合約（Spot / Swap）

```
positionValue = margin × leverage

做多 (Long):
  maxProfit = ((tp - entry) / entry) × leverage × margin
  maxLoss   = ((entry - sl) / entry) × leverage × margin

做空 (Short):
  maxProfit = ((entry - tp) / entry) × leverage × margin
  maxLoss   = ((sl - entry) / entry) × leverage × margin

riskReward = maxProfit / maxLoss
accountRiskPct = maxLoss / totalEquity × 100
```

### 從風險反推止損

```
用戶指定最大虧損金額 (maxLossUsd):
  stopLossDistance = maxLossUsd / (margin × leverage)

做多: sl = entry × (1 - stopLossDistance)
做空: sl = entry × (1 + stopLossDistance)
```

### 期權 (Options)

```
買方 (Buyer):
  maxLoss = 總權利金 (Total Premium Paid)
  breakeven (Call) = strike + (premiumBtc / ctMult)（以 BTC 價格計）
  breakeven (Put) = strike - (premiumBtc / ctMult)

權利金計算:
  premiumUsd = askPx × ctMult × underlyingPrice × contracts
  BTC: ctMult = 0.01
  ETH: ctMult = 0.1

損益計算（各價格點）:
  Call intrinsic = max(0, btcPrice - strike) × ctMult × contracts
  Put intrinsic = max(0, strike - btcPrice) × ctMult × contracts
  Buy payoff = intrinsic - premiumUsd
  Sell payoff = premiumUsd - intrinsic

價差策略 (Spread):
  淨成本 = 買入權利金 - 賣出權利金
  maxLoss = 淨成本
  maxProfit = (行權價差 × ctMult × contracts) - 淨成本
```

### 網格機器人 (Grid Bot)

```
每格利潤 ≈ (maxPx - minPx) / gridNum / 平均價格
最大風險 = 投入金額（若跌破 minPx 持有全部基礎資產）
無固定 maxProfit — 取決於震盪次數和幅度
```

### DCA 機器人

```
平均成本 = Σ(各批次金額) / Σ(各批次數量)
總投入 = initOrdAmt + safetyOrdAmt × Σ(volMult^i), i=0 to maxSafetyOrds-1
maxLoss = 總投入（若歸零，但幾乎不可能）
tpPct 觸發時獲利 = 平均成本 × tpPct × 總持倉
```

---

## validate-plan.mjs 驗證邏輯

此工具會**覆蓋** AI 生成的 risk 數值，用 params 重新計算：

1. 從 `params` 讀取 entry、tp、sl、leverage、margin
2. 判斷方向：`isLong = (entry < tp)`
3. 計算 maxProfit、maxLoss（公式如上）
4. 計算 riskReward
5. 覆蓋 `risk.maxProfit`、`risk.maxLoss`、`risk.riskReward`
6. 如果 R/R < 1.0：添加嚴重警告
7. 如果 R/R < 1.5：添加建議警告

期權驗證：
1. 識別 option_buy / option_sell 步驟
2. 計算每腿權利金
3. 在價格範圍內（0.5x - 2.5x strike）掃描最大收益
4. 覆蓋 risk 數值

**用法**:
```bash
echo '{"strategies": [...]}' | node tools/validate-plan.mjs
node tools/validate-plan.mjs --plan /path/to/plan.json
```

---

## 風險警告模板

### R/R < 1.0
```
⚠️ 風險回報比僅 1:{rr}，遠低於建議值 1:1.5。最大虧損 ({maxLoss}) 大於最大收益 ({maxProfit})，
長期執行此策略的期望值 (EV) 為負。建議調整止盈目標或縮小止損範圍以改善風險回報比。
```

### R/R < 1.5
```
⚠️ 風險回報比 1:{rr}，低於建議最低值 1:1.5。此策略需要較高勝率才能長期獲利。
請確認您對方向判斷的信心足夠。
```

### 持倉集中度 > 30%
```
⚠️ 單一持倉超過帳戶 30%，集中度過高。建議降低保證金或分散投資。
```

### 餘額不足
```
⚠️ 帳戶可用餘額不足以執行此計劃。
可用: ${available} USDT
需要: ${required} USDT (保證金 ${margin} × 安全比 1.25)
建議: 降低保證金至 ${maxAffordable} USDT
```
