#!/bin/bash

echo "=== Memora Termux Bot & Server Mode ==="
pkg update && pkg upgrade -y
pkg install -y nodejs cloudflared curl tar

mkdir -p ~/memora/Secert
curl -sL https://github.com/Seif796/memora/archive/refs/heads/main.tar.gz | tar -xz --strip-components=1 -C ~/memora

if [ ! -f ~/memora/Secert/.env ]; then
cat << 'EOF' > ~/memora/Secert/.env
PORT=3000
ENABLE_WHATSAPP=true
WHATSAPP_BOT_PHONE=201144554222
TELEGRAM_BOT_TOKEN=9072223985:AAEdNMwOUAiZabPHAfIu0RK0JyIddVwLy34
TELEGRAM_CHAT_ID=
ALLOW_SIGNUP=false
REQUIRE_OTP=false
EOF
fi

cd ~/memora
npm install
termux-wake-lock

(
    while true; do
        node server.js
        CODE=$?
        if [ "$CODE" -ne 42 ]; then
            break
        fi
        sleep 2
    done
) &

cloudflared tunnel --url http://localhost:3000
