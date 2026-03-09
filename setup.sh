#!/bin/bash
# CEX Trading Plan Skill — Setup Script

echo "=== CEX Trading Plan Skill Setup ==="

# 1. Install OKX MCP (if not already installed)
if ! command -v okx-trade-mcp &> /dev/null; then
  echo "Installing okx-trade-mcp..."
  npm install -g okx-trade-mcp okx-trade-cli
else
  echo "✓ okx-trade-mcp already installed ($(okx-trade-mcp --version 2>/dev/null || echo 'unknown version'))"
fi

# 2. Check OKX config
if [ -f ~/.okx/config.toml ]; then
  echo "✓ OKX config found at ~/.okx/config.toml"
else
  echo "⚠ OKX config not found. Creating template..."
  mkdir -p ~/.okx
  cat > ~/.okx/config.toml << 'TOML'
[profiles.demo]
api_key = "YOUR_DEMO_API_KEY"
secret_key = "YOUR_DEMO_SECRET_KEY"
passphrase = "YOUR_DEMO_PASSPHRASE"
simulated = true

[profiles.live]
api_key = "YOUR_LIVE_API_KEY"
secret_key = "YOUR_LIVE_SECRET_KEY"
passphrase = "YOUR_LIVE_PASSPHRASE"
simulated = false
TOML
  echo "  → Edit ~/.okx/config.toml with your API credentials"
fi

# 3. Install tool dependencies
echo "Installing tool dependencies..."
cd "$(dirname "$0")/tools" && npm install
cd ..

echo ""
echo "=== Setup Complete ==="
echo ""
echo "MCP Server Configuration (add to your agent config):"
echo '  "okx-DEMO-simulated-trading": {'
echo '    "command": "okx-trade-mcp",'
echo '    "args": ["--profile", "demo", "--modules", "all"]'
echo '  }'
echo ""
echo "For live trading (use with caution):"
echo '  "okx-LIVE-real-money": {'
echo '    "command": "okx-trade-mcp",'
echo '    "args": ["--profile", "live", "--modules", "all"]'
echo '  }'
