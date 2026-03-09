# OKX 期權策略參考文件

> OpenClaw Trading Skill — Option Strategies Reference

---

## 1. OKX 期權合約 ID 格式

格式：`{ULY}-{EXPIRY}-{STRIKE}-{TYPE}`

| 欄位 | 說明 | 範例 |
|------|------|------|
| ULY | 標的資產 (Underlying) | `BTC-USD`, `ETH-USD` |
| EXPIRY | 到期日，格式 YYMMDD | `260326` = 2026 年 3 月 26 日 |
| STRIKE | 行使價，以 USD 整數表示 | `90000` |
| TYPE | 期權類型 | `C` (Call) 或 `P` (Put) |

**完整範例：** `BTC-USD-260326-90000-C`
— 代表 BTC 看漲期權，行使價 $90,000，到期日 2026-03-26。

---

## 2. 合約規格

| 標的 | ctMult (合約乘數) | 含義 | Premium 報價幣種 |
|------|-------------------|------|------------------|
| BTC options | `0.01` | 1 張合約 = 0.01 BTC | BTC |
| ETH options | `0.1` | 1 張合約 = 0.1 ETH | ETH |

- Premium（權利金）以標的幣種報價：BTC 期權以 BTC 計價，ETH 期權以 ETH 計價。

---

## 3. Premium Calculation（權利金計算）

### 公式

```
premiumUsd = askPx × ctMult × underlyingPrice × contracts
```

### 計算範例

| 參數 | 值 |
|------|-----|
| askPx | 0.0165 BTC |
| ctMult | 0.01 |
| BTC price | $87,500 |
| contracts | 1 |

```
premiumUsd = 0.0165 × 0.01 × 87,500 × 1 = $14.44
```

> 買入此期權的成本（最大虧損）為 **$14.44**。

---

## 4. Payoff Calculation（損益計算）

### 到期時 Intrinsic Value（內在價值）

針對每個價格點計算：

| 類型 | Intrinsic Value 公式 |
|------|---------------------|
| Call | `max(0, btcPrice - strike) × ctMult × contracts` |
| Put | `max(0, strike - btcPrice) × ctMult × contracts` |

### 買方與賣方損益

| 方向 | Payoff 公式 |
|------|------------|
| Buy (買方) | `intrinsic - premiumUsd` |
| Sell (賣方) | `premiumUsd - intrinsic` |

### Breakeven（損益兩平點）

| 類型 | Breakeven 公式（以 BTC 價格表示） |
|------|-------------------------------|
| Long Call | `strike + (premiumBtc / ctMult)`，或 `strike + premiumUsd / ctMult / contracts` |
| Long Put | `strike - (premiumBtc / ctMult)` |

---

## 5. Supported Strategies（支持的策略）

### 5.1 Buy Call（買入看漲期權）

- **適用場景：** 看漲市場 (Bullish outlook)，希望限制下行風險
- **最大虧損 (Max Loss)：** 支付的權利金 (Premium paid)
- **最大獲利 (Max Profit)：** 理論上無上限 (Unlimited)
- **executionSteps：** 1 步 (`option_buy`)，不需要 TP/SL
- **planExplain 必須包含：**
  - 選擇該行使價的理由
  - 選擇該到期日的理由
  - 權利金計算過程
  - 最大風險金額
  - 損益兩平點
  - Time decay（時間衰減）影響分析

---

### 5.2 Buy Put（買入看跌期權）

- **適用場景：** 看跌市場 (Bearish outlook)，或對沖現有多頭部位 (Hedge existing long position)
- **最大虧損 (Max Loss)：** 支付的權利金
- **最大獲利 (Max Profit)：** Strike - Premium（若標的跌至 0）
- **結構：** 與 Buy Call 相同，但 `optType="P"`

---

### 5.3 Bull Call Spread（牛市看漲價差）

- **適用場景：** 溫和看漲 (Moderately bullish)，希望降低成本
- **結構：** 買入較低行使價 Call + 賣出較高行使價 Call（相同到期日）
- **最大虧損 (Max Loss)：** 淨權利金支出 = buy premium - sell premium
- **最大獲利 (Max Profit)：**
  ```
  (High strike - Low strike) × ctMult × contracts - net premium
  ```
- **executionSteps：** 2 步 (`option_buy` + `option_sell`)

---

### 5.4 Bear Put Spread（熊市看跌價差）

- **適用場景：** 溫和看跌 (Moderately bearish)
- **結構：** 買入較高行使價 Put + 賣出較低行使價 Put（相同到期日）
- **最大虧損 (Max Loss)：** 淨權利金支出 (Net premium paid)
- **最大獲利 (Max Profit)：**
  ```
  (High strike - Low strike) × ctMult × contracts - net premium
  ```

---

### 5.5 Straddle（跨式組合）

- **適用場景：** 預期大幅波動但方向不確定
- **結構：** 買入同一行使價 (ATM) 的 Call + Put，相同到期日
- **最大虧損 (Max Loss)：** 兩張期權的權利金總和 (Total premium)
- **最大獲利 (Max Profit)：** 任一方向理論上無上限
- **Breakeven：** `strike ± total premium`

---

### 5.6 Strangle（寬跨式組合）

- **適用場景：** 與 Straddle 類似但成本較低，需要更大幅度的波動才能獲利
- **結構：** 買入 OTM Call（較高行使價）+ 買入 OTM Put（較低行使價），相同到期日
- **最大虧損 (Max Loss)：** 兩張期權的權利金總和 (Total premium)
- **Breakeven：**
  - 上方：`high strike + total premium`
  - 下方：`low strike - total premium`

---

## 6. MCP Execution Flow for Options

期權交易的 MCP 執行流程，依序如下：

1. **取得合約列表：** 呼叫 `option_get_instruments`，設定 `uly="BTC-USD"` → 取得所有有效的 instId 清單
2. **選擇合約：** 根據所需的 strike 和 expiry 篩選適當的合約
3. **取得即時報價：** 呼叫 `market_get_ticker`，傳入期權的 instId → 取得當前 askPx（買入用）或 bidPx（賣出用）
4. **計算權利金：**
   ```
   premiumUsd = askPx × ctMult × currentBtcPrice × contracts
   ```
5. **確認餘額：** 呼叫 `account_get_balance` 驗證帳戶是否有足夠資金
6. **下單：** 呼叫 `option_place_order`，使用已驗證的 instId

---

## 7. Critical Rules（必須遵守）

1. **絕對不可捏造 instId** — 必須透過 `option_get_instruments` 驗證合約是否存在
2. **絕對不可猜測 premium** — 必須從即時 ticker 取得報價
3. **Premium 計算必須精確至小數點後 2 位**
4. **planExplain 必須包含以下所有項目：**
   - 行使價選擇理由 (Strike selection rationale)
   - 到期日選擇理由 (Expiry rationale)
   - 權利金計算過程 (Premium calculation process)
   - 最大風險金額 (Max risk)
   - 損益兩平點 (Breakeven point)
   - 時間衰減影響 (Time decay impact)
5. **期權計劃不需要 TP/SL execution steps** — 買方的最大虧損即為權利金
6. **賣方策略必須警告無限風險潛力** (Unlimited risk potential for sellers)
7. **到期日應在 90 天以內** — 超過 90 天的期權流動性堪憂 (Liquidity concern for longer-dated options)

---

## 8. executionStep Format for Options

### 單腿策略範例（Buy Call）

```json
{
  "step": 1,
  "action": "買入 BTC Call 期權, Strike $90,000, 到期 2026-03-26",
  "type": "option_buy",
  "instId": "BTC-USD-260326-90000-C",
  "price": 90000,
  "premiumBtc": 0.0165,
  "premiumUsd": 14.44,
  "contracts": 1,
  "expiry": "2026-03-26",
  "optType": "C",
  "size": "1 張合約 (0.01 BTC), 權利金 $14.44",
  "note": "ATM Call, 到期 17 天, askPx=0.0165",
  "pl": null
}
```

### 多腿策略 (Multi-leg Strategies)

每一腿為獨立的 step。例如 Bull Call Spread 需要 2 個 steps：
- Step 1: `option_buy`（買入較低行使價 Call）
- Step 2: `option_sell`（賣出較高行使價 Call）

### params 設定規則

| 參數 | 說明 | 備註 |
|------|------|------|
| `params.entry` | 行使價 (Strike price) | — |
| `params.tp` | 獲利目標 BTC 價格 (Profit target) | 必須與 entry、sl 不同 |
| `params.sl` | 止損觸發 BTC 價格 (Loss trigger) | 必須與 entry、tp 不同 |
| `params.leverage` | `1` | 期權不使用槓桿 |
| `params.margin` | 權利金總成本 (Total premium cost) | — |

> **注意：** `params.entry`、`params.tp`、`params.sl` 三者必須各不相同。
