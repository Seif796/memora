#!/bin/bash

echo "=== Memora Termux Bot & Server Mode ==="
pkill -f "node server.js" 2>/dev/null || true
pkill -f cloudflared 2>/dev/null || true

if ! command -v node >/dev/null 2>&1 || ! command -v cloudflared >/dev/null 2>&1; then
    pkg update && pkg upgrade -y
    pkg install -y nodejs cloudflared curl tar
fi

mkdir -p ~/memora/Secert
curl -sL "https://github.com/Seif796/memora/archive/refs/heads/main.tar.gz?t=$(date +%s)" | tar -xz --strip-components=1 -C ~/memora

if [ ! -f ~/memora/Secert/.env ]; then
cat << 'EOF' > ~/memora/Secert/.env
PORT=3000
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
ALLOW_SIGNUP=false
REQUIRE_OTP=true
SYNC_KEY=
EOF
fi

# The bot token is a secret: this script never writes one and the repo never holds one. It
# comes from Secert/.env or from the environment. Say so out loud when it is missing, instead
# of leaving him with a bot that quietly answers nothing.
BOT_TOKEN=$(grep -E '^TELEGRAM_BOT_TOKEN=' ~/memora/Secert/.env 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '[:space:]')
if [ -z "$BOT_TOKEN" ] && [ -z "${TELEGRAM_BOT_TOKEN:-}" ]; then
    echo ""
    echo "!! مفيش توكن للبوت. السيرفر هيشتغل، والبوت لأ."
    echo "!! No Telegram bot token: the server starts, the bot stays off."
    echo "   حط TELEGRAM_BOT_TOKEN=... في ~/memora/Secert/.env (أو اعمله export) وشغّل الأمر تاني."
    echo ""
fi
# Only he reads this file, and only from this phone.
chmod 600 ~/memora/Secert/.env 2>/dev/null || true

if ! grep -qE '^SYNC_KEY=.{16,}' ~/memora/Secert/.env; then
    NEW_KEY=$(node -e "console.log(require('crypto').randomBytes(24).toString('hex'))")
    grep -v '^SYNC_KEY=' ~/memora/Secert/.env > ~/memora/Secert/.env.tmp || true
    echo "SYNC_KEY=$NEW_KEY" >> ~/memora/Secert/.env.tmp
    mv ~/memora/Secert/.env.tmp ~/memora/Secert/.env
    echo "[Security] Generated random SYNC_KEY in ~/memora/Secert/.env"
fi

if [ -n "$PREFIX" ] && [ -d "$PREFIX/bin" ]; then
    cat << 'SHORTCUT' > "$PREFIX/bin/memora"
#!/bin/bash
curl -sL "https://raw.githubusercontent.com/Seif796/memora/main/termux-start.sh?t=$(date +%s)" | bash
SHORTCUT
    chmod +x "$PREFIX/bin/memora"
fi

cd ~/memora
if [ ! -d node_modules ]; then
    npm install
fi

termux-wake-lock 2>/dev/null || true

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

cloudflared tunnel --url http://localhost:3000 2>&1 | while IFS= read -r line; do
    URL=$(echo "$line" | grep -oE 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' | head -n 1)
    if [ -n "$URL" ]; then
        echo ""
        echo "Your Server : $URL"
        echo ""
    fi
done
