// notify-update.js
// Sends "new update available" to your Memora Telegram bot chat.
// Put this file next to server.js, then run:
//     node notify-update.js            (uses the version in version.json)
//     node notify-update.js 2.0.5      (use this version instead)
// The token is read from your .env file at run time. It is never printed or saved here.

const fs = require('node:fs');
const path = require('node:path');

// 1) Read .env the same way server.js does: Secert/.env first, then .env
function loadEnv() {
    const secretEnv = path.join(__dirname, 'Secert', '.env');
    const rootEnv = path.join(__dirname, '.env');
    const envPath = fs.existsSync(secretEnv) ? secretEnv : rootEnv;
    if (!fs.existsSync(envPath)) return;
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
        const t = line.trim();
        if (!t || t.startsWith('#')) continue;
        const i = t.indexOf('=');
        if (i === -1) continue;
        const key = t.slice(0, i).trim();
        const value = t.slice(i + 1).trim().replace(/^["']|["']$/g, '');
        if (!process.env[key]) process.env[key] = value;
    }
}

// 2) Find the chat id: TELEGRAM_CHAT_ID in .env, or Secert/chat-id.txt (saved when you press /start)
function getChatId() {
    if (process.env.TELEGRAM_CHAT_ID) return process.env.TELEGRAM_CHAT_ID;
    const file = path.join(__dirname, 'Secert', 'chat-id.txt');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
}

// 3) Version: from the command line, or version.json
function getVersion() {
    if (process.argv[2]) return process.argv[2].replace(/^v/i, '');
    try {
        return JSON.parse(fs.readFileSync(path.join(__dirname, 'version.json'), 'utf8')).version;
    } catch {
        return '';
    }
}

async function main() {
    loadEnv();
    const token = process.env.TELEGRAM_BOT_TOKEN || '';
    const chatId = getChatId();
    const version = getVersion();

    if (!token) throw new Error('TELEGRAM_BOT_TOKEN not found in Secert/.env or .env');
    if (!chatId) throw new Error('No chat id. Send /start to your bot once, or set TELEGRAM_CHAT_ID.');
    if (!version) throw new Error('No version. Pass one: node notify-update.js 2.0.5');

    const text = `🚀 New Memora update available: v${version}\nSend /update to the bot to install it.`;

    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text }),
        signal: AbortSignal.timeout(10000)
    });
    const data = await res.json().catch(() => ({}));
    if (!data.ok) throw new Error(`Telegram refused: ${data.description || res.status}`);
    console.log(`Sent update message for v${version}.`);
}

// Errors are printed without the token.
main().catch((err) => {
    console.error('Error:', err.message);
    process.exitCode = 1;
});
