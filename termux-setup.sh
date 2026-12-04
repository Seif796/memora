#!/bin/bash
set -e

echo "=== Fast Native Termux Setup for Memora ==="
pkg update && pkg upgrade -y
pkg install -y nodejs cloudflared

npm install
echo ""
echo "Setup complete! Run:"
echo "  node server.js"
echo "And in a second Termux tab:"
echo "  cloudflared tunnel --url http://localhost:3000"
