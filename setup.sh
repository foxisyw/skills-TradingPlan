#!/bin/bash
set -e

echo "=== CEX Trading Agent for OpenClaw — Setup ==="
echo ""

# Install tool dependencies
echo "[1/3] Installing tool dependencies..."
cd "$(dirname "$0")/tools"
npm install --omit=dev
cd ..

# Check .env
echo "[2/3] Checking .env configuration..."
if [ ! -f .env ]; then
  echo "  ⚠  No .env file found. Copying from .env.example..."
  cp .env.example .env
  echo "  → Please edit .env with your MINIMAX_API_KEY"
fi

# Check OKX credentials
echo "[3/3] Checking OKX credentials..."
if [ -f "$HOME/.okx/config.toml" ]; then
  echo "  ✓  ~/.okx/config.toml found"
else
  echo "  ⚠  ~/.okx/config.toml not found"
  echo "  → Create it with your OKX API credentials. See README.md for format."
fi

echo ""
echo "=== Setup complete ==="
echo ""
echo "To install as OpenClaw skill:"
echo "  ln -s \$(pwd) ~/.openclaw/skills/cex-trading-agent"
echo ""
echo "Then start chatting with OpenClaw about trading!"
