# CEX Trading Plan Skills

OKX 交易計劃助手 — OpenClaw Skill

透過對話理解用戶交易意圖，獲取市場信號，生成交易計劃並執行。

## 功能

- **Free Flow**: 用戶輸入完整交易想法，直接生成計劃
- **Easy Flow**: 用戶表達方向意圖，AI 引導收集信息後生成計劃
- **Signal Dashboard**: 市場信號分析（Funding Rate, OI, L/S Ratio, RSI）
- **Multi-Risk Plans**: 自動生成保守/穩健/進取三種風險等級計劃
- **One-Click Execution**: 確認後透過 MCP 工具直接在 OKX 下單
- **Plan Adjustment**: 對話式修改計劃參數

## 支持產品

| 產品 | 說明 |
|------|------|
| Spot | 現貨買賣 |
| Swap | 永續合約（支持槓桿） |
| Option | 期權策略（Call/Put/Spread/Straddle） |
| Grid Bot | 網格機器人 |
| DCA Bot | 定投機器人 |

## 依賴

- [okx-trade-mcp](https://www.npmjs.com/package/okx-trade-mcp) — OKX MCP Server
- `~/.okx/config.toml` — OKX API 認證

## 安裝

```bash
# 1. 安裝 OKX MCP
npm install -g okx-trade-mcp okx-trade-cli

# 2. 配置 API 認證
# 編輯 ~/.okx/config.toml

# 3. 運行 setup
chmod +x setup.sh && ./setup.sh
```

## MCP 配置

```json
{
  "okx-DEMO-simulated-trading": {
    "command": "okx-trade-mcp",
    "args": ["--profile", "demo", "--modules", "all"]
  },
  "okx-LIVE-real-money": {
    "command": "okx-trade-mcp",
    "args": ["--profile", "live", "--modules", "all"]
  }
}
```

## 文件結構

```
├── SKILL.md              # 主要技能定義
├── docs/
│   ├── mcp-tools.md      # MCP 工具參數參考
│   ├── plan-schema.md    # 計劃 JSON Schema
│   ├── risk-framework.md # 風控規則
│   ├── signal-guide.md   # 信號解讀指南
│   ├── execution-playbook.md  # 執行流程
│   └── option-strategies.md   # 期權策略
├── tools/
│   ├── validate-plan.mjs # P&L 驗證工具
│   └── market-signals.mjs # 市場信號工具
└── examples/             # 範例計劃 JSON
```

## 安全機制

- 預設使用 Demo 帳戶（模擬交易）
- 真實帳戶需三重確認
- 硬性風控規則（2% 單筆風險、30% 最大持倉、槓桿上限）
- P&L 驗證工具防止 AI 幻覺
- 執行失敗自動回滾

## License

MIT
