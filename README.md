# Memora

Location-aware task manager with WhatsApp OTP sign-in, Chromium automation (`whatsapp-web.js`), and Termux + Cloudflare Tunnel support.

## Termux Setup (Android Phone Server + Chromium + Cloudflare Tunnel)

1. Put the project folder at `~/memora` in Termux, then run:
   ```bash
   pkg update && pkg upgrade -y
   pkg install -y proot-distro cloudflared git
   proot-distro install alpine
   proot-distro login alpine --termux-home -- sh -c 'apk update && apk add --no-cache nodejs npm chromium && cd ~/memora && PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true npm install'
   ```
2. Start the server inside Alpine:
   ```bash
   termux-wake-lock
   proot-distro login alpine --termux-home -- sh -c 'cd ~/memora && node server.js'
   ```
   When `WHATSAPP PAIRING CODE` prints in the terminal, open WhatsApp on your phone -> **Linked Devices** -> **Link a Device** -> **Link with phone number**, and enter the code.
3. In a second Termux session, expose the website with a public HTTPS URL:
   ```bash
   cloudflared tunnel --url http://localhost:3000
   ```
   Copy the generated `https://....trycloudflare.com` URL.
