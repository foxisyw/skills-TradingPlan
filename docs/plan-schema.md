# 交易計劃 JSON Schema

> **MANDATORY**: 生成計劃前必須閱讀本文件，確保 JSON 結構正確。

---

## 完整 Schema

```json
{
  "planId": "string — 唯一標識符",
  "name": "string — 策略名稱（簡短，如「合約做多」「現貨 DCA」）",
  "tag": "保守|穩健|進取",
  "icon": "string — 1 個對應 emoji",
  "direction": "long|short|neutral",
  "asset": "string — 幣種（如 BTC、ETH、SOL）",
  "productType": "spot|swap|option|grid_bot|dca_bot|mixed",
  "desc": "string — 一句話描述策略核心邏輯",
  "fit": "string — 適合什麼類型的交易者",
  "planExplain": "string — 3-4 句解釋策略邏輯和推薦原因",
  "analysis": "string — 市場分析（含具體指標數據如 RSI、EMA 方向等）",

  "signals": {
    "fundingRate": "string — 如 +0.01%",
    "openInterest": "string — 如 32.5B USDT",
    "oiChange24h": "string — 如 +2.3%",
    "lsRatio": "string — 如 1.05",
    "volumeChange24h": "string — 如 +15%",
    "signalSummary": "string — 綜合信號判斷",
    "weights": {
      "fundingRate": "number 0-1",
      "oi": "number 0-1",
      "lsRatio": "number 0-1",
      "volume": "number 0-1"
    }
  },

  "params": {
    "entry": "number — 入場價",
    "tp": "number — 止盈價",
    "sl": "number — 止損價",
    "margin": "number — 保證金/投入金額 (USDT)",
    "leverage": "number — 槓桿倍數（無槓桿填 1）",
    "instId": "string — OKX 合約 ID"
  },

  "executionSteps": [
    {
      "step": "number — 步驟序號",
      "action": "string — 動作描述",
      "type": "market|limit|stop|dca|tp|sl|option_buy|option_sell|grid_bot|dca_bot",
      "instId": "string — OKX 合約 ID（可選，僅需在跨合約時指定）",
      "side": "buy|sell（可選）",
      "price": "number — 具體價格",
      "size": "string — 金額或數量描述",
      "note": "string — 為什麼在這個價位（1 句話）",
      "pl": "string|null — 預計盈虧（如 '+$30' 或 '-$20'），入場步驟填 null"
    }
  ],

  "risk": {
    "maxProfit": "string — 如 +$30",
    "maxLoss": "string — 如 -$20",
    "riskReward": "string — 如 1:1.5",
    "accountRiskPct": "string — 如 4%",
    "warning": "string — 風險警告文字"
  },

  "reasoning": "string — 為什麼這個計劃適合用戶（引用用戶的具體數字和偏好）"
}
```

---

## executionSteps 規則

### 基本規則
- 簡單策略：**3 步**（入場 → 止盈 → 止損）
- 最多不超過 **5 步**
- 最後必須有 tp 和 sl（grid_bot / dca_bot 除外）
- 每步 `note` 解釋原因（1 句話）
- `price` 必須是基於實時市場價格的**具體數字**
- 不要為了顯得專業而增加不必要的步驟

### Type 值說明
| type | 說明 | 何時使用 |
|------|------|----------|
| `market` | 市價單入場 | 立即入場 |
| `limit` | 限價單入場 | 等待回調或突破入場 |
| `stop` | 條件觸發單 | 突破某價位後觸發 |
| `dca` | 分批買入 | 分批建倉 |
| `tp` | 止盈 | 目標價位平倉 |
| `sl` | 止損 | 風控平倉 |
| `option_buy` | 買入期權 | 買 Call/Put |
| `option_sell` | 賣出期權 | 賣 Call/Put |
| `grid_bot` | 網格機器人 | 區間震盪交易 |
| `dca_bot` | DCA 機器人 | 定投策略 |

### 禁止行為
- 禁止把 leverage（槓桿）作為一個 step — 槓桿放在 `params.leverage`
- 禁止 `price` 填槓桿倍數或百分比 — 必須是市場價格
- 禁止所有步驟使用相同 price（特別是期權計劃）

---

## 期權附加欄位

期權步驟額外需要：
```json
{
  "instId": "BTC-USD-260326-90000-C",
  "premiumBtc": 0.0165,
  "premiumUsd": 14.44,
  "contracts": 1,
  "expiry": "2026-03-26",
  "optType": "C"
}
```

> **必須**從 `option_get_instruments` 和 `market_get_ticker` 獲取真實數據。
> **禁止**自行編造 instId 或 premiumBtc。

期權 params 規則：
- `entry` = 行權價 (Strike Price)
- `tp` = 止盈目標價（BTC 到達此價時獲利）
- `sl` = 止損觸發價（BTC 到達此價時平倉）
- `leverage` = 1（期權不使用槓桿）
- `margin` = 權利金成本（Buy）或最大可能虧損（Sell）
- entry、tp、sl 三者**必須各不相同**

---

## Grid Bot 附加欄位

```json
{
  "gridParams": {
    "maxPx": 95000,
    "minPx": 80000,
    "gridNum": 10,
    "investmentUsd": 500
  }
}
```

規則：
- `maxPx` > 當前價格（網格上限）
- `minPx` < 當前價格（網格下限）
- `gridNum`: 5-30，不超過 50
- `investmentUsd` ≥ 10 USDT
- Grid bot 計劃**不需要 tp/sl 步驟**

---

## DCA Bot 附加欄位

```json
{
  "dcaParams": {
    "initOrdAmt": 100,
    "safetyOrdAmt": 50,
    "maxSafetyOrds": 3,
    "pxSteps": 0.03,
    "pxStepsMult": 1.2,
    "volMult": 1.5,
    "tpPct": 0.03
  }
}
```

- `pxSteps` 是比例（0.03 = 3%），不是美元金額
- DCA bot 計劃**不需要 tp/sl 步驟**

---

## 完整範例

### 範例 1：現貨做多

```json
{
  "planId": "spot-btc-long-001",
  "name": "現貨做多 BTC",
  "tag": "保守",
  "icon": "🟢",
  "direction": "long",
  "asset": "BTC",
  "productType": "spot",
  "desc": "以市價買入 BTC 現貨，設置止盈止損",
  "fit": "保守型交易者，不想使用槓桿",
  "planExplain": "目前 BTC 價格在 EMA7 上方，RSI 55 偏強但未超買，短線動能向上。以市價買入現貨，止盈設在近期阻力位 $90,125，止損設在 EMA25 支撐下方 $85,750。無槓桿，風險有限。",
  "analysis": "BTC $87,500, EMA7 > EMA25 金叉, RSI 55, 24H +2.3%, Funding Rate +0.01%",
  "signals": {
    "fundingRate": "+0.01%",
    "openInterest": "32.5B USDT",
    "oiChange24h": "+2.3%",
    "lsRatio": "1.05",
    "signalSummary": "偏多信號"
  },
  "params": {
    "entry": 87500,
    "tp": 90125,
    "sl": 85750,
    "margin": 500,
    "leverage": 1,
    "instId": "BTC-USDT"
  },
  "executionSteps": [
    {
      "step": 1,
      "action": "以市價買入 BTC 現貨",
      "type": "market",
      "instId": "BTC-USDT",
      "side": "buy",
      "price": 87500,
      "size": "500 USDT",
      "note": "EMA7 > EMA25 金叉，趨勢偏多",
      "pl": null
    },
    {
      "step": 2,
      "action": "設置止盈 @ $90,125",
      "type": "tp",
      "price": 90125,
      "size": "全部持倉",
      "note": "近期阻力位",
      "pl": "+$15"
    },
    {
      "step": 3,
      "action": "設置止損 @ $85,750",
      "type": "sl",
      "price": 85750,
      "size": "全部持倉",
      "note": "EMA25 支撐下方",
      "pl": "-$10"
    }
  ],
  "risk": {
    "maxProfit": "+$15",
    "maxLoss": "-$10",
    "riskReward": "1:1.5",
    "accountRiskPct": "1%",
    "warning": null
  },
  "reasoning": "用戶看漲 BTC，投入 500U，偏好保守。現貨無槓桿最適合，風險僅限投入金額的 2%。"
}
```

### 範例 2：合約做空

```json
{
  "planId": "swap-btc-short-001",
  "name": "合約做空 BTC",
  "tag": "穩健",
  "icon": "🔴",
  "direction": "short",
  "asset": "BTC",
  "productType": "swap",
  "desc": "做空 BTC 永續合約，3 倍槓桿",
  "fit": "有合約經驗的交易者",
  "planExplain": "BTC 在 $88,000 遇到強阻力，RSI 68 接近超買，資金費率偏高顯示多方擁擠。以 3 倍槓桿做空，止盈設在 $84,500 支撐位，止損設在 $89,500。風險回報比 1:2。",
  "analysis": "BTC $88,000, RSI 68 接近超買, Funding Rate +0.03% 偏高, EMA7 趨平",
  "params": {
    "entry": 88000,
    "tp": 84500,
    "sl": 89500,
    "margin": 500,
    "leverage": 3,
    "instId": "BTC-USDT-SWAP"
  },
  "executionSteps": [
    {
      "step": 1,
      "action": "市價做空 BTC-USDT-SWAP",
      "type": "market",
      "instId": "BTC-USDT-SWAP",
      "side": "sell",
      "price": 88000,
      "size": "500 USDT 保證金, 3x 槓桿",
      "note": "RSI 68 接近超買，阻力位做空",
      "pl": null
    },
    {
      "step": 2,
      "action": "止盈 @ $84,500",
      "type": "tp",
      "price": 84500,
      "size": "全部持倉",
      "note": "前期支撐位",
      "pl": "+$59.66"
    },
    {
      "step": 3,
      "action": "止損 @ $89,500",
      "type": "sl",
      "price": 89500,
      "size": "全部持倉",
      "note": "突破阻力即止損",
      "pl": "-$25.57"
    }
  ],
  "risk": {
    "maxProfit": "+$59.66",
    "maxLoss": "-$25.57",
    "riskReward": "1:2.3",
    "accountRiskPct": "2.6%"
  },
  "reasoning": "用戶看空 BTC，500U 資金，中等風險偏好。3x 合約做空適合有經驗交易者。"
}
```

### 範例 3：網格機器人

```json
{
  "planId": "grid-btc-001",
  "name": "BTC 現貨網格",
  "tag": "穩健",
  "icon": "🔲",
  "direction": "neutral",
  "asset": "BTC",
  "productType": "grid_bot",
  "desc": "在 $80,000-$95,000 區間自動低買高賣",
  "fit": "認為市場將震盪的交易者",
  "planExplain": "BTC 過去兩週在 $80,000-$95,000 區間震盪。設置 10 格網格機器人自動在區間內低買高賣，預計每格利潤約 1.5%。投入 500 USDT。",
  "params": {
    "entry": 87500,
    "tp": 95000,
    "sl": 80000,
    "margin": 500,
    "leverage": 1,
    "instId": "BTC-USDT"
  },
  "executionSteps": [
    {
      "step": 1,
      "action": "啟動 BTC 現貨網格機器人",
      "type": "grid_bot",
      "price": null,
      "size": "500 USDT 投入",
      "note": "在 $80,000-$95,000 區間自動低買高賣",
      "pl": null,
      "gridParams": {
        "maxPx": 95000,
        "minPx": 80000,
        "gridNum": 10,
        "investmentUsd": 500
      }
    }
  ],
  "risk": {
    "maxProfit": "視震盪次數而定",
    "maxLoss": "-$500（若 BTC 跌破 $80,000 網格下限）",
    "riskReward": "N/A（網格策略）",
    "warning": "若 BTC 單邊突破區間，網格策略將停止獲利。跌破下限會持有全部 BTC 倉位。"
  },
  "reasoning": "用戶認為 BTC 震盪，網格機器人最適合。10 格覆蓋 $15,000 區間，每格約 $1,500。"
}
```
