# OKX MCP Tool Parameter Reference

> **OpenClaw Trading Skill — MCP 工具參數速查手冊**
>
> 本文件為 AI 呼叫 MCP 工具前的參數查閱參考。每個工具列出完整參數名稱、型別、是否必填，以及常見注意事項。

---

## Global Notes / 全域注意事項

| 規則 | 說明 |
|------|------|
| **所有 OKX 回傳值皆為字串** | 數值欄位一律回傳 `string`，運算前必須 `parseFloat()` 或 `Number()` 轉型 |
| **[WRITE] 工具會執行真實交易** | 標記 `[WRITE]` 的工具會下單 / 撤單 / 改倉，呼叫前須經使用者確認 |
| **時間戳皆為毫秒級字串** | `after`、`before`、`begin`、`end` 等時間參數皆為 Unix ms 字串 |
| **Critical 欄位** | 表格中 Critical = `Y` 代表必填，缺少會導致呼叫失敗 |

---

## 1. MARKET TOOLS — 行情工具（公開端點，無需授權）

> 用於取得即時行情、K 線、資金費率、持倉量、深度、合約規格與標記價格。所有工具皆為唯讀，不需帳戶授權。

### `market_get_ticker`

取得單一交易對的即時行情快照。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instId` | string | Y | — | 交易對 ID，例如 `BTC-USDT`、`BTC-USDT-SWAP` |

### `market_get_candles`

取得 K 線（OHLCV）資料。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instId` | string | Y | — | 交易對 ID |
| `bar` | string | N | `"1m"` | K 線週期：`1m/3m/5m/15m/30m/1H/2H/4H/6H/12H/1D/1W/1M/3M` |
| `after` | string | N | — | 請求此時間戳之前的數據（ms） |
| `before` | string | N | — | 請求此時間戳之後的數據（ms） |
| `limit` | number | N | `100` | 回傳筆數，最大 100 |
| `history` | boolean | N | `false` | 設為 `true` 取得更早的歷史 K 線 |

### `market_get_funding_rate`

取得永續合約資金費率。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instId` | string | Y | — | 永續合約 ID（僅限 SWAP），例如 `BTC-USDT-SWAP` |
| `history` | boolean | N | `false` | 設為 `true` 取得歷史資金費率 |
| `after` | string | N | — | 請求此時間戳之前的數據（ms） |
| `before` | string | N | — | 請求此時間戳之後的數據（ms） |
| `limit` | number | N | — | 回傳筆數 |

### `market_get_open_interest`

取得未平倉合約數量。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instType` | string | Y | — | `"SWAP"` \| `"FUTURES"` \| `"OPTION"` |
| `instId` | string | N | — | 交易對 ID |
| `uly` | string | N | — | 標的，例如 `BTC-USDT` |

### `market_get_orderbook`

取得訂單簿深度。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instId` | string | Y | — | 交易對 ID |
| `sz` | number | N | `1` | 深度檔數，最大 `400` |

### `market_get_instruments`

取得可交易產品的合約規格。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instType` | string | Y | — | `"SPOT"` \| `"MARGIN"` \| `"SWAP"` \| `"FUTURES"` \| `"OPTION"` |
| `instId` | string | N | — | 交易對 ID |
| `uly` | string | N* | — | 標的（**OPTION 必填**），例如 `BTC-USD` |
| `instFamily` | string | N | — | 交易對家族 |

### `market_get_mark_price`

取得標記價格。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instType` | string | Y | — | `"MARGIN"` \| `"SWAP"` \| `"FUTURES"` \| `"OPTION"` |
| `instId` | string | N | — | 交易對 ID |
| `uly` | string | N | — | 標的 |

### Market Tools Notes / 行情工具注意事項

- `market_get_candles` 回傳的資料依時間 **倒序**（最新在前），繪圖或計算指標時需先 `reverse()`。
- `market_get_funding_rate` 僅適用 SWAP 合約，傳入 SPOT 或 FUTURES 的 `instId` 會報錯。
- `market_get_instruments` 查詢 OPTION 時，`uly` 為必填參數，否則回傳為空。
- `market_get_orderbook` 的 `sz` 超過 `400` 會被截斷，不會報錯。

---

## 2. ACCOUNT TOOLS — 帳戶工具（私有端點，需授權）

> 查詢帳戶餘額、持倉、帳戶設定、最大可開量及手續費率。皆為唯讀。

### `account_get_balance`

取得帳戶餘額。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `ccy` | string | N | — | 幣種，可逗號分隔多個，例如 `"BTC"` 或 `"BTC,ETH"` |

### `account_get_positions`

取得持倉資訊。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instType` | string | N | — | 產品類型 |
| `instId` | string | N | — | 交易對 ID |
| `posId` | string | N | — | 持倉 ID |

### `account_get_config`

取得帳戶設定（帳戶模式、槓桿、持倉模式等）。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| *(無參數)* | — | — | — | 直接呼叫即可 |

### `account_get_max_size`

取得最大可開倉量。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instId` | string | Y | — | 交易對 ID |
| `tdMode` | string | Y | — | `"cross"` \| `"isolated"` |
| `px` | string | N | — | 委託價格（限價單時建議填入以取得更準確結果） |
| `leverage` | string | N | — | 槓桿倍數 |
| `ccy` | string | N | — | 保證金幣種 |

### `account_get_trade_fee`

取得手續費率。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instType` | string | Y | — | 產品類型，例如 `"SPOT"`、`"SWAP"` |
| `instId` | string | N | — | 交易對 ID（可取得該幣對的精確費率） |

### Account Tools Notes / 帳戶工具注意事項

- `account_get_balance` 不帶 `ccy` 時回傳所有幣種餘額，資料量較大。
- `account_get_positions` 不帶任何參數時回傳所有持倉。
- `account_get_max_size` 的結果受帳戶模式（單幣種 / 跨幣種 / 組合保證金）影響，建議先用 `account_get_config` 確認帳戶模式。

---

## 3. SPOT TOOLS — 現貨交易工具（私有端點）

> 現貨下單、策略委託、撤單、查詢訂單及成交明細。

### `spot_place_order` [WRITE]

現貨下單。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instId` | string | Y | — | 交易對 ID，例如 `BTC-USDT` |
| `tdMode` | string | Y | — | `"cash"` \| `"cross"` \| `"isolated"` |
| `side` | string | Y | — | `"buy"` \| `"sell"` |
| `ordType` | string | Y | — | `"market"` \| `"limit"` \| `"post_only"` \| `"fok"` \| `"ioc"` |
| `sz` | string | Y | — | 委託數量 |
| `px` | string | N | — | 委託價格（`limit` / `post_only` / `fok` / `ioc` 訂單必填） |
| `clOrdId` | string | N | — | 用戶自定義訂單 ID |
| `tpTriggerPx` | string | N | — | 止盈觸發價 |
| `slTriggerPx` | string | N | — | 止損觸發價 |

### `spot_place_algo_order` [WRITE]

現貨策略委託（條件單 / OCO）。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instId` | string | Y | — | 交易對 ID |
| `tdMode` | string | Y | — | `"cash"` \| `"cross"` \| `"isolated"` |
| `side` | string | Y | — | `"buy"` \| `"sell"` |
| `ordType` | string | Y | — | `"conditional"` \| `"oco"` |
| `sz` | string | Y | — | 委託數量 |
| `tpTriggerPx` | string | N | — | 止盈觸發價 |
| `tpOrdPx` | string | N | — | 止盈委託價（`-1` = 市價） |
| `slTriggerPx` | string | N | — | 止損觸發價 |
| `slOrdPx` | string | N | — | 止損委託價（`-1` = 市價） |

### `spot_cancel_order` [WRITE]

撤銷現貨訂單。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instId` | string | Y | — | 交易對 ID |
| `ordId` | string | N | — | 訂單 ID（`ordId` 與 `clOrdId` 至少填一個） |
| `clOrdId` | string | N | — | 用戶自定義訂單 ID |

### `spot_get_orders`

查詢現貨訂單。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `status` | string | N | — | `"open"` \| `"history"` \| `"archive"` |
| `instId` | string | N | — | 交易對 ID |
| `limit` | number | N | — | 回傳筆數 |
| `after` | string | N | — | 請求此 ID 之前的數據 |
| `before` | string | N | — | 請求此 ID 之後的數據 |
| `begin` | string | N | — | 開始時間（ms） |
| `end` | string | N | — | 結束時間（ms） |

### `spot_get_fills`

查詢現貨成交明細。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `archive` | boolean | N | `false` | 設為 `true` 查詢歸檔成交（更早的歷史） |
| `instId` | string | N | — | 交易對 ID |
| `ordId` | string | N | — | 訂單 ID |
| `limit` | number | N | — | 回傳筆數 |
| `after` | string | N | — | 請求此 ID 之前的數據 |
| `before` | string | N | — | 請求此 ID 之後的數據 |
| `begin` | string | N | — | 開始時間（ms） |
| `end` | string | N | — | 結束時間（ms） |

### Spot Tools Notes / 現貨工具注意事項

- `spot_place_order`：市價買入時 `sz` 為 **報價幣金額**（如 USDT 數量），市價賣出時 `sz` 為 **基礎幣數量**。
- `spot_cancel_order`：`ordId` 與 `clOrdId` 至少提供一個，否則無法定位訂單。
- `tpOrdPx` / `slOrdPx` 設為 `"-1"` 表示觸發後以市價執行。
- `tdMode` 使用 `"cash"` 為普通現貨交易；`"cross"` / `"isolated"` 為槓桿交易。

---

## 4. SWAP TOOLS — 永續合約工具（私有端點）

> 永續合約下單、設槓桿、策略委託、撤銷策略單、平倉、查詢持倉 / 訂單 / 成交。

### `swap_place_order` [WRITE]

永續合約下單。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instId` | string | Y | — | 合約 ID，例如 `BTC-USDT-SWAP` |
| `tdMode` | string | Y | — | `"cross"` \| `"isolated"` |
| `side` | string | Y | — | `"buy"` \| `"sell"` |
| `ordType` | string | Y | — | `"market"` \| `"limit"` \| `"post_only"` \| `"fok"` \| `"ioc"` |
| `sz` | string | Y | — | 委託數量（**張數**） |
| `posSide` | string | N | — | `"long"` \| `"short"` \| `"net"`（雙向持倉模式必填） |
| `px` | string | N | — | 委託價格（限價單必填） |
| `reduceOnly` | boolean | N | — | 是否只減倉 |
| `clOrdId` | string | N | — | 用戶自定義訂單 ID |
| `tpTriggerPx` | string | N | — | 止盈觸發價 |
| `slTriggerPx` | string | N | — | 止損觸發價 |

### `swap_set_leverage` [WRITE]

設定合約槓桿。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instId` | string | Y | — | 合約 ID |
| `lever` | string | Y | — | 槓桿倍數，例如 `"10"` |
| `mgnMode` | string | Y | — | `"cross"` \| `"isolated"` |
| `posSide` | string | N | — | `"long"` \| `"short"`（逐倉雙向持倉模式必填） |

### `swap_place_algo_order` [WRITE]

永續合約策略委託。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instId` | string | Y | — | 合約 ID |
| `tdMode` | string | Y | — | `"cross"` \| `"isolated"` |
| `side` | string | Y | — | `"buy"` \| `"sell"` |
| `ordType` | string | Y | — | `"conditional"` \| `"oco"` |
| `sz` | string | Y | — | 委託數量（張數） |
| `posSide` | string | N | — | `"long"` \| `"short"` \| `"net"` |
| `tpTriggerPx` | string | N | — | 止盈觸發價 |
| `tpOrdPx` | string | N | — | 止盈委託價（`-1` = 市價） |
| `slTriggerPx` | string | N | — | 止損觸發價 |
| `slOrdPx` | string | N | — | 止損委託價（`-1` = 市價） |

### `swap_cancel_algo_orders` [WRITE]

批量撤銷永續合約策略委託。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `orders` | array | Y | — | 策略單陣列，每個元素為 `{ algoId: string, instId: string }` |

### `swap_close_position` [WRITE]

市價平倉。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instId` | string | Y | — | 合約 ID |
| `mgnMode` | string | Y | — | `"cross"` \| `"isolated"` |
| `posSide` | string | N | — | `"long"` \| `"short"` \| `"net"`（雙向持倉模式必填） |
| `autoCxl` | boolean | N | — | 是否自動撤銷掛單 |

### `swap_get_positions`

查詢永續合約持倉。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instType` | string | N | `"SWAP"` | 產品類型 |
| `instId` | string | N | — | 合約 ID |
| `posId` | string | N | — | 持倉 ID |

### `swap_get_orders`

查詢永續合約訂單。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `status` | string | N | — | `"open"` \| `"history"` \| `"archive"` |
| `instType` | string | N | — | 產品類型 |
| `instId` | string | N | — | 合約 ID |
| `limit` | number | N | — | 回傳筆數 |
| `after` | string | N | — | 請求此 ID 之前的數據 |
| `before` | string | N | — | 請求此 ID 之後的數據 |
| `begin` | string | N | — | 開始時間（ms） |
| `end` | string | N | — | 結束時間（ms） |

### `swap_get_fills`

查詢永續合約成交明細。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `archive` | boolean | N | `false` | 設為 `true` 查詢歸檔成交 |
| `instType` | string | N | — | 產品類型 |
| `instId` | string | N | — | 合約 ID |
| `ordId` | string | N | — | 訂單 ID |
| `limit` | number | N | — | 回傳筆數 |
| `after` | string | N | — | 請求此 ID 之前的數據 |
| `before` | string | N | — | 請求此 ID 之後的數據 |
| `begin` | string | N | — | 開始時間（ms） |
| `end` | string | N | — | 結束時間（ms） |

### Swap Tools Notes / 永續合約工具注意事項

- **合約面值**：`BTC-USDT-SWAP` 每張合約 = **0.01 BTC**；`ETH-USDT-SWAP` 每張合約 = **0.1 ETH**。`sz` 為張數而非幣數。
- **雙向持倉模式** 下，`posSide` 為必填；單向持倉模式可省略或填 `"net"`。先用 `account_get_config` 確認持倉模式。
- `swap_set_leverage` 在開倉前呼叫；已有持倉時改槓桿會影響保證金率。
- `swap_close_position` 為市價全部平倉。若需部分平倉，使用 `swap_place_order` 搭配 `reduceOnly: true`。
- `swap_cancel_algo_orders` 的 `orders` 為陣列，可一次撤銷多筆策略單。

---

## 5. OPTION TOOLS — 選擇權工具（私有端點）

> 選擇權下單、查詢合約規格、查詢 Greeks 及撤單。

### `option_place_order` [WRITE]

選擇權下單。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instId` | string | Y | — | 合約 ID，格式 `BTC-USD-YYMMDD-STRIKE-C/P`，例如 `BTC-USD-241227-100000-C` |
| `tdMode` | string | Y | — | `"cash"` \| `"cross"` \| `"isolated"`（買方用 `"cash"`，賣方用 `"cross"` 或 `"isolated"`） |
| `side` | string | Y | — | `"buy"` \| `"sell"` |
| `ordType` | string | Y | — | `"market"` \| `"limit"` \| `"post_only"` \| `"fok"` \| `"ioc"` |
| `sz` | string | Y | — | 委託數量（張數） |
| `px` | string | N | — | 委託價格（限價單必填） |
| `reduceOnly` | boolean | N | — | 是否只減倉 |
| `clOrdId` | string | N | — | 用戶自定義訂單 ID |

### `option_get_instruments`

查詢選擇權合約規格。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `uly` | string | Y | — | 標的，例如 `"BTC-USD"` |
| `expTime` | string | N | — | 到期日篩選，格式 `YYMMDD`，例如 `"241227"` |

### `option_get_greeks`

查詢選擇權 Greeks。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `uly` | string | Y | — | 標的，例如 `"BTC-USD"` |
| `expTime` | string | N | — | 到期日篩選，格式 `YYMMDD` |

### `option_cancel_order` [WRITE]

撤銷選擇權訂單。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instId` | string | Y | — | 合約 ID |
| `ordId` | string | N | — | 訂單 ID（`ordId` 與 `clOrdId` 至少填一個） |
| `clOrdId` | string | N | — | 用戶自定義訂單 ID |

### Option Tools Notes / 選擇權工具注意事項

- **instId 格式**：`{幣種}-USD-{YYMMDD}-{行使價}-{C或P}`，例如 `BTC-USD-241227-100000-C`。
- **tdMode 買賣方差異**：買方（付權利金）用 `"cash"`；賣方（收權利金、需保證金）用 `"cross"` 或 `"isolated"`。
- `option_get_instruments` 不帶 `expTime` 時回傳該標的所有到期日的合約，資料量很大。
- 選擇權流動性通常低於現貨 / 永續，市價單滑點風險較高，建議使用限價單。

---

## 6. GRID BOT TOOLS — 網格機器人工具（私有端點）

> 建立、停止及查詢網格策略（現貨網格 / 合約網格）。

### `grid_create_order` [WRITE]

建立網格策略。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `instId` | string | Y | — | 交易對 ID |
| `algoOrdType` | string | Y | — | `"grid"`（現貨網格）\| `"contract_grid"`（合約網格） |
| `maxPx` | string | Y | — | 網格上界價格 |
| `minPx` | string | Y | — | 網格下界價格 |
| `gridNum` | string | Y | — | 網格數量 |
| `runType` | string | Y | — | `"1"`（等差 Arithmetic）\| `"2"`（等比 Geometric） |
| `quoteSz` | string | N* | — | 投入的報價幣數量（**現貨網格必填**） |
| `direction` | string | N* | — | `"long"` \| `"short"` \| `"neutral"`（**合約網格必填**） |
| `lever` | string | N* | — | 槓桿倍數（**合約網格必填**） |
| `sz` | string | N* | — | 投入的保證金數量（**合約網格必填**） |
| `triggerPx` | string | N | — | 觸發價，達到後才啟動網格 |
| `tpPx` | string | N | — | 止盈價 |
| `slPx` | string | N | — | 止損價 |

### `grid_stop_order` [WRITE]

停止網格策略。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `algoId` | string | Y | — | 策略 ID |
| `algoOrdType` | string | Y | — | `"grid"` \| `"contract_grid"` |
| `instId` | string | Y | — | 交易對 ID |
| `stopType` | string | N | — | `"1"`（平倉並停止）\| `"2"`（僅撤單停止）。合約網格適用 |

### `grid_get_orders`

查詢網格策略。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `algoOrdType` | string | Y | — | `"grid"` \| `"contract_grid"` |
| `status` | string | N | — | `"active"` \| `"history"` |
| `instId` | string | N | — | 交易對 ID |
| `algoId` | string | N | — | 策略 ID |
| `limit` | number | N | — | 回傳筆數 |
| `after` | string | N | — | 請求此 ID 之前的數據 |
| `before` | string | N | — | 請求此 ID 之後的數據 |

### Grid Bot Notes / 網格機器人注意事項

- 現貨網格 (`"grid"`) 需提供 `quoteSz`；合約網格 (`"contract_grid"`) 需提供 `direction`、`lever`、`sz`。
- `gridNum` 決定網格密度；數量越多，每格利潤越小但成交頻率越高。
- `runType` 等差適合窄幅震盪，等比適合寬幅區間。
- `grid_stop_order` 的 `stopType`：合約網格建議用 `"1"` 平倉停止以避免殘留持倉。

---

## 7. DCA BOT TOOLS — 定投機器人工具（私有端點）

> 建立、停止及查詢 DCA（Dollar Cost Averaging）策略。

### `dca_create_order` [WRITE]

建立 DCA 策略。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `type` | string | Y | — | `"spot"` \| `"contract"` |
| `instId` | string | Y | — | 交易對 ID |
| `initOrdAmt` | string | Y | — | 首單金額 |
| `safetyOrdAmt` | string | Y | — | 安全訂單金額 |
| `maxSafetyOrds` | string | Y | — | 最大安全訂單數 |
| `pxSteps` | string | Y | — | 價格偏差步長（百分比） |
| `pxStepsMult` | string | Y | — | 價格偏差步長倍數 |
| `volMult` | string | Y | — | 安全訂單量倍數 |
| `tpPct` | string | Y | — | 止盈百分比 |
| `triggerType` | string | N* | — | 觸發類型（**現貨 DCA 必填**） |
| `lever` | string | N* | — | 槓桿倍數（**合約 DCA 必填**） |
| `side` | string | N* | — | `"buy"` \| `"sell"`（**合約 DCA 必填**） |

### `dca_stop_order` [WRITE]

停止 DCA 策略。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `type` | string | Y | — | `"spot"` \| `"contract"` |
| `algoId` | string | Y | — | 策略 ID |
| `instId` | string | Y | — | 交易對 ID |
| `stopType` | string | N | — | `"1"`（平倉停止）\| `"2"`（僅撤單停止） |

### `dca_get_orders`

查詢 DCA 策略。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| `type` | string | Y | — | `"spot"` \| `"contract"` |
| `status` | string | N | — | `"active"` \| `"history"` |
| `algoId` | string | N | — | 策略 ID |
| `limit` | number | N | — | 回傳筆數 |
| `after` | string | N | — | 請求此 ID 之前的數據 |
| `before` | string | N | — | 請求此 ID 之後的數據 |

### DCA Bot Notes / 定投機器人注意事項

- 現貨 DCA 需填 `triggerType`；合約 DCA 需填 `lever` 及 `side`。
- `pxSteps` 為百分比，例如 `"1"` 代表 1%。`pxStepsMult` 控制每層安全單間距的遞增倍數。
- `volMult` 控制安全單金額的遞增倍數（馬丁格爾倍投邏輯）。
- `maxSafetyOrds` 決定最大加倉次數，直接影響最大資金佔用量。

---

## 8. SYSTEM TOOLS — 系統工具

> 查詢 MCP 伺服器的模組可用性與授權狀態。

### `system_get_capabilities`

查詢系統能力與授權狀態。

| Parameter | Type | Critical | Default | Description |
|-----------|------|----------|---------|-------------|
| *(無參數)* | — | — | — | 直接呼叫即可 |

### System Notes / 系統工具注意事項

- 在執行任何 Private 端點工具前，建議先呼叫 `system_get_capabilities` 確認授權狀態與可用模組。
- 若授權失敗，所有 Account / Spot / Swap / Option / Grid / DCA 工具都會回傳錯誤。

---

## Quick Reference — 工具分類速查

| 類別 | 工具數量 | 授權 | WRITE 工具 |
|------|---------|------|-----------|
| Market | 7 | 不需要 | 0 |
| Account | 5 | 需要 | 0 |
| Spot | 5 | 需要 | 3 (`place_order`, `place_algo_order`, `cancel_order`) |
| Swap | 8 | 需要 | 5 (`place_order`, `set_leverage`, `place_algo_order`, `cancel_algo_orders`, `close_position`) |
| Option | 4 | 需要 | 2 (`place_order`, `cancel_order`) |
| Grid Bot | 3 | 需要 | 2 (`create_order`, `stop_order`) |
| DCA Bot | 3 | 需要 | 2 (`create_order`, `stop_order`) |
| System | 1 | 不需要 | 0 |
| **Total** | **36** | — | **14** |
