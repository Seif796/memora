#!/bin/bash
set -e

echo "=== Memora Termux Setup ==="
pkg update && pkg upgrade -y
pkg install -y proot-distro cloudflared git

if [ ! -d "$PREFIX/var/lib/proot-distro/installed-rootfs/alpine" ]; then
    proot-distro install alpine
fi

echo "=== Installing Node.js & Chromium inside Alpine ==="
proot-distro login alpine -- sh -c "
    apk update &&
    apk add --no-cache nodejs npm chromium &&
    cd $(pwd) &&
    PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true npm install
"

echo ""
echo "Setup complete!"
echo "1) Run the Memora server + WhatsApp bot inside Alpine:"
echo "   proot-distro login alpine -- sh -c 'cd $(pwd) && node server.js'"
echo "2) In a second Termux tab, expose the site with Cloudflare Tunnel:"
echo "   cloudflared tunnel --url http://localhost:3000"
