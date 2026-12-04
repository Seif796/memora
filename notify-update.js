// notify-update.js
// Sends "new update available" to your Memora Telegram bot chat.
// Usage:
//     node notify-update.js            (uses version.json; prompts for token if not in env)
//     node notify-update.js 2.1.4      (use this version instead)
// When prompted or passed via TELEGRAM_BOT_TOKEN env var, the token is NEVER saved to disk.

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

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

function getChatId() {
    if (process.env.TELEGRAM_CHAT_ID) return process.env.TELEGRAM_CHAT_ID.trim();
    const file = path.join(__dirname, 'Secert', 'chat-id.txt');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
}

function getVersion() {
    if (process.argv[2] && !process.argv[2].startsWith('--')) return process.argv[2].replace(/^v/i, '');
    try {
        return JSON.parse(fs.readFileSync(path.join(__dirname, 'version.json'), 'utf8')).version;
    } catch {
        return '';
    }
}

function ask(question) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise((resolve) => {
        rl.question(question, (ans) => {
            rl.close();
            resolve(ans.trim());
        });
    });
}

async function main() {
    const forcePrompt = process.argv.includes('--prompt');
    const envTokenBeforeLoad = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
    loadEnv();

    let token = forcePrompt ? envTokenBeforeLoad : (process.env.TELEGRAM_BOT_TOKEN || '').trim();
    if (!token) {
        token = await ask('Enter Telegram Bot Token (not saved): ');
    }

    let chatId = getChatId();
    if (!chatId) {
        chatId = await ask('Enter Telegram Chat ID (not saved): ');
    }

    const version = getVersion();
    if (!token) throw new Error('TELEGRAM_BOT_TOKEN is required.');
    if (!chatId) throw new Error('TELEGRAM_CHAT_ID is required.');
    if (!version) throw new Error('No version found in version.json.');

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

main().catch((err) => {
    console.error('Error:', err.message);
    process.exitCode = 1;
});
