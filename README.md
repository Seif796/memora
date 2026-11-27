# Memora

Location-aware task manager with WhatsApp OTP sign-in, Chromium automation (`whatsapp-web.js`), and Termux + Cloudflare Tunnel support.

## Termux Setup (Android Phone Server + Chromium + Cloudflare Tunnel)

1. Run the setup script inside Termux:
   ```bash
   chmod +x termux-setup.sh
   ./termux-setup.sh
   ```
2. Start the server inside Alpine:
   ```bash
   proot-distro login alpine -- sh -c "cd $(pwd) && node server.js"
   ```
   When `WHATSAPP PAIRING CODE` prints in the terminal, open WhatsApp on your phone -> **Linked Devices** -> **Link a Device** -> **Link with phone number**, and enter the code.
3. In a second Termux session, expose the website with a public HTTPS URL:
   ```bash
   cloudflared tunnel --url http://localhost:3000
   ```
   Copy the generated `https://....trycloudflare.com` URL.
