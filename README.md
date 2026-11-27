# Memora

Location-aware task manager with Sign In / Sign Up, SQLite database (`memora.db`), Telegram bot signup notifications, and zero external npm dependencies (runs easily on PC and on an Android phone using Termux).

## Setup & Run (PC or Phone via Termux)

1. Install Node.js (v22+ or v24+):
   - On Android Termux:
     ```bash
     pkg update && pkg install nodejs git
     ```
2. Copy `.env.example` to `.env` and add your Telegram Bot Token:
   ```env
   PORT=3000
   TELEGRAM_BOT_TOKEN=your_bot_token_here
   TELEGRAM_CHAT_ID=
   ```
   > Send `/start` to your Telegram bot once so the server can automatically detect your `TELEGRAM_CHAT_ID` on the first signup (or put your chat ID directly in `.env`).
3. Start the server:
   ```bash
   node server.js
   ```
4. Open `http://localhost:3000` in your browser.

> Note: Browser Geolocation & Notification APIs require `http://localhost:3000` or HTTPS. If you open the phone server from another device on Wi-Fi, use an HTTPS tunnel (like Cloudflare Tunnel).
