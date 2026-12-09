# Memora

Live Site: https://seif796.github.io/memora/

Location-aware task manager with a phone-hosted server, Telegram notifications, in-app updates and proximity alerts.

## Local / Termux Server

1. Install Node.js and Cloudflare Tunnel in Termux:
   ```bash
   pkg update && pkg upgrade -y
   pkg install -y nodejs cloudflared
   ```
2. Install packages and run:
   ```bash
   npm install
   node server.js
   ```
3. Optional tunnel:
   ```bash
   cloudflared tunnel --url http://localhost:3000
   ```
