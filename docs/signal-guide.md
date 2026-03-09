# 市場信號指南

> 本文件定義各類市場信號的來源、解讀方式和權重系統。

---

## 信號來源

### Tier 1 — OKX MCP（始終可用）

| 信號 | MCP 工具 | 參數 | 解讀 |
|------|----------|------|------|
| 當前價格 + 24H 變化 | `market_get_ticker` | instId: `{ASSET}-USDT` | 基礎價格參考 |
| K 線 (OHLCV) | `market_get_candles` | instId, bar: `4H`, limit: 50 | 計算 EMA、RSI、ATR |
| 資金費率 | `market_get_funding_rate` | instId: `{ASSET}-USDT-SWAP` | 市場情緒指標 |
| 持倉量 (OI) | `market_get_open_interest` | instType: `SWAP`, instId | 資金流入/流出 |
| 訂單簿深度 | `market_get_orderbook` | instId, sz: 20 | 買賣壓力分析 |
| 標記價格 | `market_get_mark_price` | instType: `SWAP`, instId | 與指數偏離度 |

### Tier 2 — 自定義工具（按需獲取）

| 信號 | 工具 | 數據源 |
|------|------|--------|
| L/S Ratio（多空比） | `market-signals.mjs` | OKX Rubik API |
| Top Trader L/S Ratio | `market-signals.mjs` | OKX Rubik API |
| OI + Volume 歷史 | `market-signals.mjs` | OKX Rubik API |
| Taker Buy/Sell Volume | `market-signals.mjs` | OKX Rubik API |

```bash
node tools/market-signals.mjs --symbol BTC --format json
```

### Tier 3 — Web Search（用戶要求時）

| 信號 | 工具 | 用途 |
|------|------|------|
| 市場新聞 | WebSearch | "{ASSET} crypto market news today" |
| 特定事件 | WebSearch | 用戶提及的新聞或事件 |

---

## 技術分析（AI 從 K 線數據計算）

### EMA (Exponential Moving Average)

從 `market_get_candles` 返回的 OHLCV 數據計算：

- **EMA7**: 7 週期指數移動平均（短線動能）
- **EMA25**: 25 週期指數移動平均（中線趨勢）
- **金叉**: EMA7 上穿 EMA25 → 看漲信號
- **死叉**: EMA7 下穿 EMA25 → 看空信號

```
EMA 計算:
multiplier = 2 / (period + 1)
EMA[i] = close[i] × multiplier + EMA[i-1] × (1 - multiplier)
```

### RSI (Relative Strength Index, 14 週期)

- < 30: 超賣（潛在反彈機會）
- 30-50: 弱勢
- 50-70: 偏強
- > 70: 超買（潛在回調風險）

```
RSI 計算:
gain = avg of positive changes over 14 periods
loss = avg of negative changes over 14 periods
RS = gain / loss
RSI = 100 - (100 / (1 + RS))
```

### ATR (Average True Range, 14 週期)

用於設定止損距離：
- 止損建議 = 入場價 ± 1.5 × ATR

```
TR = max(high - low, abs(high - prevClose), abs(low - prevClose))
ATR = SMA of TR over 14 periods
```

---

## 信號解讀規則

### 資金費率 (Funding Rate)

| 數值 | 解讀 | 交易影響 |
|------|------|----------|
| > +0.03% | 極端正值，多方過度擁擠 | 做空信號（逆勢） |
| +0.01% ~ +0.03% | 偏多，正常 | 趨勢確認（偏多） |
| -0.01% ~ +0.01% | 中性 | 無明確信號 |
| -0.03% ~ -0.01% | 偏空 | 趨勢確認（偏空） |
| < -0.03% | 極端負值，空方過度擁擠 | 做多信號（逆勢） |

### 持倉量 (Open Interest)

| 變化 | 價格方向 | 解讀 |
|------|----------|------|
| OI ↑ + 價格 ↑ | 上漲 | 強勢多頭趨勢，新資金流入做多 |
| OI ↑ + 價格 ↓ | 下跌 | 強勢空頭趨勢，新資金流入做空 |
| OI ↓ + 價格 ↑ | 上漲 | 空頭平倉推動上漲（軋空），趨勢可能減弱 |
| OI ↓ + 價格 ↓ | 下跌 | 多頭平倉推動下跌，趨勢可能減弱 |

### 多空比 (L/S Ratio)

| 數值 | 解讀 |
|------|------|
| > 1.5 | 極度偏多 — 潛在做空機會（逆勢） |
| 1.1 ~ 1.5 | 偏多 — 趨勢確認 |
| 0.9 ~ 1.1 | 中性 — 多空平衡 |
| 0.5 ~ 0.9 | 偏空 — 趨勢確認 |
| < 0.5 | 極度偏空 — 潛在做多機會（逆勢） |

### Taker Volume Ratio

| 數值 | 解讀 |
|------|------|
| Buy ratio > 0.55 | 主動買入多，短線偏多 |
| 0.45 ~ 0.55 | 平衡 |
| Buy ratio < 0.45 | 主動賣出多，短線偏空 |

---

## 信號權重系統

### 預設權重

| 信號 | 權重 | 何時增加 |
|------|------|----------|
| Funding Rate | 0.20 | 短線交易、逆勢策略 |
| Open Interest | 0.25 | 趨勢確認、突破策略 |
| L/S Ratio | 0.20 | 逆勢策略、極端值 |
| Volume | 0.20 | 突破確認、成交量策略 |
| Technical (EMA/RSI) | 0.15 | 波段交易、技術分析 |

### 綜合信號得分

```
score = Σ(signal_score[i] × weight[i])

各信號得分 (-1 到 +1):
- 強烈看多 = +1
- 偏多 = +0.5
- 中性 = 0
- 偏空 = -0.5
- 強烈看空 = -1

綜合判斷:
  score > 0.5  → 偏多
  score > 0.25 → 略偏多
  -0.25 ~ 0.25 → 中性
  score < -0.25 → 略偏空
  score < -0.5  → 偏空
```

### 用戶權重調整

用戶可以透過對話調整：
- "我更看重 funding rate" → funding rate 權重 ×1.5，其他等比縮減
- "忽略技術分析" → technical 權重設為 0，其他等比增加
- "只看 OI 和 volume" → 只保留這兩個信號，各 0.5

---

## 研判規則（綜合分析時使用）

1. EMA7 > EMA25 且 RSI < 70 → 偏多信號
2. EMA7 < EMA25 且 RSI > 30 → 偏空信號
3. RSI > 70 → 超買，即使趨勢向上也降低信心
4. RSI < 30 → 超賣，即使趨勢向下也降低信心
5. 24H 漲跌幅 > 3% → 強趨勢，提高信心
6. 資金費率為正且較高 (>0.02%) → 市場過度做多，逆勢風險
7. OI 上升 + 價格上升 → 強趨勢確認
8. OI 下降 + 價格上升 → 軋空反彈，持續性存疑

---

## 信號儀表板 Markdown 輸出模板

```markdown
## 📡 {asset} 市場信號 [{DEMO|LIVE}]

**當前價格**: ${price} ({change24h} 24H)

| 信號 | 數值 | 方向 | 解讀 |
|------|------|------|------|
| Funding Rate | {rate} | {arrow} {bias} | {interpretation} |
| OI | {oi} ({oiChange}) | {arrow} {bias} | {interpretation} |
| L/S Ratio | {ratio} | {arrow} {bias} | {interpretation} |
| Volume 24H | {vol} ({volChange}) | {arrow} {bias} | {interpretation} |
| EMA7/EMA25 | {crossover} | {arrow} {bias} | {interpretation} |
| RSI (14) | {rsi} | {arrow} {bias} | {interpretation} |

**綜合信號**: {summary} (權重得分: {score}/1.0)

---
回覆「生成計劃」基於信號生成交易計劃 | 「刷新」更新信號
```

方向箭頭: ↗️ 偏多, ↘️ 偏空, → 中性
