# Execution Playbook — OpenClaw Trading Skill

> 本文件為 AI (LLM) 透過 OKX MCP tools 逐步執行交易計畫的操作參考手冊。
> AI 直接編排 MCP tool calls 來完成下單、設定止盈止損、以及異常回滾。

---

## 1. Pre-Execution Checklist (執行前檢查)

在執行**任何**交易之前，必須依序完成以下檢查：

| # | 檢查項目 | MCP Tool | 驗證條件 |
|---|---------|----------|---------|
| 1 | 確認 MCP 連線與認證 | `system_get_capabilities` | 回傳 connected = true 且 authenticated = true |
| 2 | 確認可用餘額 | `account_get_balance` | 計畫所需 margin ≤ availableBalance × 0.80 |
| 3 | 確認現有持倉 | `account_get_positions` | 無衝突方向持倉；單一標的集中度 ≤ 30% |
| 4 | 取得帳戶設定 | `account_get_config` | 記錄 account level 及 position mode（net / long_short） |
| 5 | 期權專用：確認合約存在 | `option_get_instruments` | 所有 instId 皆存在且未過期 |
| 6 | 永續合約專用：確認可交易數量 | `account_get_max_size` | maxBuy / maxSell ≥ 計畫所需 sz |

**任何一項檢查失敗，立即終止執行並向使用者回報原因。**

---

## 2. Size Calculation (合約數量計算)

### 2.1 BTC-USDT-SWAP（永續合約）

OKX 永續合約以「張」為單位，1 張 = 0.01 BTC。

```
positionValueUsd = margin × leverage
positionBtc      = positionValueUsd / entry_price
contracts        = floor(positionBtc / 0.01)
sz               = String(contracts)
```

**範例：** margin = 500 USDT, leverage = 10x, entry_price = 65000

```
positionValueUsd = 500 × 10 = 5000
positionBtc      = 5000 / 65000 ≈ 0.07692
contracts        = floor(0.07692 / 0.01) = 7
sz               = "7"
```

### 2.2 Spot BTC-USDT（現貨）

- Market buy：sz = 以 quote currency (USDT) 計算的金額
- Market sell / Limit sell：sz = 以 base currency (BTC) 計算的數量
- Limit buy：sz = 以 base currency (BTC) 計算的數量

### 2.3 Options（期權）

- sz = 合約張數（string 格式）
- 每張合約的面值依 underlying 而定（BTC options 通常 1 張 = 0.01 BTC）

---

## 3. tdMode Resolution (交易模式選擇)

根據 `account_get_config` 回傳的 account level 決定 tdMode：

| Account Level | 產品類型 | tdMode |
|--------------|---------|--------|
| Level 1（簡單交易） | Spot | `"cash"` （僅支援現貨） |
| Level 2+ | Spot（一般） | `"cash"` |
| Level 2+ | Spot（槓桿） | `"cross"` 或 `"isolated"` |
| Level 2+ | Swap / Futures | `"cross"`（預設）或 `"isolated"` |
| Level 2+ | Options — 買方 | `"cash"` |
| Level 2+ | Options — 賣方 | `"cross"` 或 `"isolated"` |

**原則：** 除非交易計畫明確指定 isolated margin，否則一律使用預設值。

---

## 4. Execution by Product Type (依產品類型執行)

### 4.1 Spot (現貨)

**Step 1 — 下單**

```
spot_place_order(
  instId   = "BTC-USDT",
  tdMode   = "cash",
  side     = "buy",        // 或 "sell"
  ordType  = "market",     // 或 "limit"
  sz       = "<計算後的數量>"
)
```

**Step 2 — 驗證成交**

等待 2 秒後呼叫 `account_get_balance`，確認目標資產餘額已增加。

**Step 3 — 設定止盈止損 (TP/SL)**

```
spot_place_algo_order(
  instId      = "BTC-USDT",
  tdMode      = "cash",
  side        = "sell",
  ordType     = "oco",
  sz          = "<與 Step 1 相同>",
  tpTriggerPx = "<止盈觸發價>",
  tpOrdPx     = "-1",       // -1 表示市價執行
  slTriggerPx = "<止損觸發價>",
  slOrdPx     = "-1"        // -1 表示市價執行
)
```

**ROLLBACK：** 若 TP/SL 設定失敗，立即執行反向市價單平倉：

```
spot_place_order(
  instId  = "BTC-USDT",
  tdMode  = "cash",
  side    = "sell",
  ordType = "market",
  sz      = "<持有數量>"
)
```

---

### 4.2 Perpetual Swap (永續合約)

**Step 1 — 設定槓桿**

```
swap_set_leverage(
  instId  = "BTC-USDT-SWAP",
  lever   = "10",
  mgnMode = "cross"
)
```

**Step 2 — 開倉**

```
swap_place_order(
  instId  = "BTC-USDT-SWAP",
  tdMode  = "cross",
  side    = "buy",          // long = "buy", short = "sell"
  ordType = "market",       // 或 "limit"
  sz      = "<合約張數>"
)
```

**Step 3 — 驗證持倉**

呼叫 `swap_get_positions` 確認持倉已建立、方向與數量正確。

**Step 4 — 設定止盈止損 (TP/SL)**

```
swap_place_algo_order(
  instId      = "BTC-USDT-SWAP",
  tdMode      = "cross",
  side        = "sell",      // 平倉方向：long 用 "sell"，short 用 "buy"
  ordType     = "oco",
  sz          = "<與 Step 2 相同的合約張數>",
  tpTriggerPx = "<止盈觸發價>",
  tpOrdPx     = "-1",
  slTriggerPx = "<止損觸發價>",
  slOrdPx     = "-1"
)
```

**ROLLBACK：** 若 TP/SL 設定失敗，立即平倉：

```
swap_close_position(
  instId  = "BTC-USDT-SWAP",
  mgnMode = "cross"
)
```

---

### 4.3 Options (期權)

**Step 1 — 確認合約存在**

```
option_get_instruments(
  uly = "BTC-USD"
)
```

從回傳結果中驗證目標 instId 存在且未過期。

**Step 2 — 下單**

```
option_place_order(
  instId  = "BTC-USD-250328-80000-C",   // 範例 instId
  tdMode  = "cash",                       // 買方用 "cash"
  side    = "buy",
  ordType = "limit",                      // 或 "market"
  sz      = "<合約張數>"
)
```

**關於 TP/SL：** 期權買方的最大虧損即為已付 premium，通常不需額外設定止損。若需提前止盈，可手動設定 limit sell order。

---

### 4.4 Grid Bot (網格機器人)

單步建立，機器人自動管理所有買賣：

```
grid_create_order(
  instId      = "BTC-USDT",
  algoOrdType = "grid",
  maxPx       = "<網格上界價格>",
  minPx       = "<網格下界價格>",
  gridNum     = "<格數>",
  runType     = "1",           // 1 = 等差網格
  quoteSz     = "<投入 USDT 金額>"
)
```

建立後無需額外步驟，機器人會自動在網格範圍內掛單與成交。

---

### 4.5 DCA Bot (定投機器人)

單步建立，機器人自動管理定投與止盈：

```
dca_create_order(
  type          = "spot",
  instId        = "BTC-USDT",
  initOrdAmt    = "<首單金額 USDT>",
  safetyOrdAmt  = "<安全單金額 USDT>",
  maxSafetyOrds = "<最大安全單數>",
  pxSteps       = "<價格偏離比例>",   // 例如 "0.03" 代表 3%
  pxStepsMult   = "<步長倍數>",
  volMult       = "<加倉倍數>",
  tpPct         = "<止盈百分比>",
  triggerType   = "3"                  // 3 = 立即啟動
)
```

建立後無需額外步驟，機器人會自動執行定投策略。

---

## 5. Live Account Triple Gate (真實帳戶三重確認)

在真實帳戶執行交易前，**必須**通過以下三道確認關卡：

### Gate 1 — 風險警告

向使用者顯示：

> **Warning:** 即將在真實帳戶執行交易，所有操作將使用真實資金。確認繼續？

### Gate 2 — 計畫摘要

顯示完整的執行摘要，包含：

| 欄位 | 內容 |
|------|------|
| 交易對 | 例：BTC-USDT-SWAP |
| 方向 | Long / Short / Buy / Sell |
| 投入金額 | 例：500 USDT |
| 槓桿倍數 | 例：10x |
| 預估持倉價值 | 例：5,000 USDT |
| 止盈價格 | 例：70,000 USDT (+7.7%) |
| 止損價格 | 例：62,000 USDT (-4.6%) |
| 最大風險金額 | 例：230 USDT |

### Gate 3 — 明確確認

要求使用者輸入 **「確認」** 或 **"confirm"** 關鍵字。

**僅在三道關卡全部通過後，才可開始執行交易。**

---

## 6. Rollback Protocol (回滾協議)

當入場成功但止盈止損設定失敗時，依產品類型執行回滾：

| 產品類型 | 回滾動作 | MCP Tool |
|---------|---------|----------|
| Spot | 以市價賣出已購入的資產 | `spot_place_order` side="sell", ordType="market" |
| Swap | 平倉所有新建持倉 | `swap_close_position` instId, mgnMode |
| Options | 取消未成交的訂單 | `option_cancel_order` ordId |

**回滾後必須：**

1. 向使用者明確說明發生了什麼問題
2. 顯示回滾操作的執行結果
3. 列出可能需要使用者手動處理的事項（例如：部分成交的訂單）
4. 建議使用者到 OKX 介面確認帳戶狀態

---

## 7. Execution Progress Output (執行進度輸出)

每完成一個步驟後，向使用者顯示進度表格：

```markdown
## 執行進度

| # | 步驟 | 狀態 | 詳情 |
|---|------|------|------|
| 1 | 設定槓桿 10x | ✅ | lever=10, mgnMode=cross |
| 2 | 開倉 BTC-USDT-SWAP long | ✅ | ordId=12345, sz=7, avgPx=65012.5 |
| 3 | 驗證持倉 | ✅ | pos=7 contracts, upl=+0.02 USDT |
| 4 | 設定 TP/SL | ⏳ | 執行中... |
```

執行完成後，顯示帳戶餘額變化：

```markdown
## 帳戶餘額

| 項目 | 執行前 | 執行後 | 變化 |
|------|--------|--------|------|
| Available Balance | 10,000.00 USDT | 9,500.00 USDT | -500.00 USDT |
| Used Margin | 0.00 USDT | 500.00 USDT | +500.00 USDT |
```

---

## 8. Common Pitfalls (常見問題)

### sz 單位錯誤（最常見）

永續合約的 sz 是**合約張數**，不是 USDT 金額。必須透過 margin × leverage / price 計算後再轉換為張數。

> 錯誤：sz = "5000"（以為是 5000 USDT）
> 正確：sz = "7"（7 張合約 = 0.07 BTC ≈ 4550 USDT @ 65000）

### algo order 的 side 方向

`swap_place_algo_order` 的 side 是**平倉方向**，與開倉方向相反：
- 開 long（buy）→ 止盈止損 side = `"sell"`
- 開 short（sell）→ 止盈止損 side = `"buy"`

### Market order 滑價

市價單的實際成交價可能與計畫中的 entry price 不同。執行後應記錄實際成交均價 (avgPx)，並據此調整 TP/SL 價格（如果交易計畫中 TP/SL 是以百分比定義的）。

### Options instId 時效性

期權合約 instId 包含到期日與行使價（例：`BTC-USD-250328-80000-C`），合約會到期下架。**每次執行前必須**透過 `option_get_instruments` 確認合約仍然存在。

### Grid Bot 價格範圍

`grid_create_order` 的 maxPx 必須**高於**當前市價，minPx 必須**低於**當前市價。否則 API 會回傳錯誤。建立前應先查詢當前價格並驗證。

### DCA Bot pxSteps 是比例

pxSteps 參數是**比例值**，不是美元金額：
- `"0.03"` 代表 3% 的價格偏離
- `"0.05"` 代表 5% 的價格偏離

> 錯誤：pxSteps = "1500"（以為是 1500 USDT 的價格差）
> 正確：pxSteps = "0.03"（價格下跌 3% 時觸發下一筆安全單）
