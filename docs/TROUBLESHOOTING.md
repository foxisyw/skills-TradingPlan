# Troubleshooting

## Common Issues

### "MINIMAX_API_KEY environment variable is required"
Set the key in `.env` file:
```bash
echo "MINIMAX_API_KEY=sk-your-key-here" >> .env
```

### OKX API auth errors (51001, 51002)
1. Check `~/.okx/config.toml` exists and has correct format
2. Verify API key, secret, and passphrase are correct
3. For demo account, ensure `simulated = true` is set
4. Check API key permissions include trading

### "Cannot find module './okx-auth.mjs'"
Run `cd tools && npm install` to install dependencies.

### Option contract not found (51001)
The AI may generate an expired or non-existent option instId. The execution engine auto-finds the closest valid contract. If this still fails:
- Run `node tools/okx-instruments.mjs` to see available contracts
- Regenerate the plan

### Insufficient balance
The execution engine rejects plans using more than 80% of available USDT. Adjust the plan margin or add funds to your account.

### Streaming output looks garbled
Each line of NDJSON output is a complete JSON object. Parse line-by-line:
```bash
node tools/ai-stream.mjs --type trading_plan --intent '{"direction":"long"}' | while IFS= read -r line; do echo "$line" | jq .; done
```

### Web search returns empty
Set `BRAVE_API_KEY` in `.env`. Get a key at https://brave.com/search/api/

### Grid bot fails
- Minimum investment: $10 USDT
- Price range: upper limit must be above current price, lower limit below
- Max grid count: 50

## Debug Tips

- All tools support `--help` flag for usage info
- Debug output goes to stderr (won't interfere with JSON stdout)
- Run tools directly to test before using through the agent
- Check `~/.okx/config.toml` permissions: should be `600`
