# Memora

Location-aware task manager with fast native Termux WhatsApp integration (Baileys, no Chromium needed) and Cloudflare Tunnel support.

## Fast Termux Setup

1. Install Node.js and Cloudflare Tunnel in Termux:
   ```bash
   pkg update && pkg upgrade -y
   pkg install -y nodejs cloudflared
   ```
2. Inside `~/memora`, install dependencies and start the server:
   ```bash
   cd ~/memora
   npm install
   termux-wake-lock
   node server.js
   ```
   The 8-character `WHATSAPP PAIRING CODE` will appear in your terminal in a few seconds. Enter it in **WhatsApp -> Linked Devices -> Link a Device -> Link with phone number**.
3. In a second Termux tab, expose the site with a public HTTPS URL:
   ```bash
   cloudflared tunnel --url http://localhost:3000
   ```
