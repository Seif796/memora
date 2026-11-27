#!/bin/bash
set -e

echo "=== Memora Termux Setup ==="
pkg update && pkg upgrade -y
pkg install -y proot-distro cloudflared git

proot-distro install alpine || true

echo "=== Installing Node.js & Chromium inside Alpine ==="
proot-distro login alpine --termux-home -- sh -c '
    apk update &&
    apk add --no-cache nodejs npm chromium &&
    cd ~/memora &&
    PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true npm install
'

echo ""
echo "Setup complete!"
echo "1) Run the Memora server + WhatsApp bot:"
echo "   proot-distro login alpine --termux-home -- sh -c 'cd ~/memora && node server.js'"
echo "2) In a second Termux tab, expose the site with Cloudflare Tunnel:"
echo "   cloudflared tunnel --url http://localhost:3000"
