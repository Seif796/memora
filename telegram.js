const path = require('node:path');
const db = require(path.join(__dirname, 'db.js'));

let cachedChatId = process.env.TELEGRAM_CHAT_ID || '';
let lastUpdateOffset = 0;

function getBotToken() {
    return process.env.TELEGRAM_BOT_TOKEN || '';
}

async function tgRequest(method, payload) {
    const token = getBotToken();
    if (!token) return null;

    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {})
    });
    return res.json();
}

async function resolveChatId() {
    if (cachedChatId) return cachedChatId;

    try {
        const data = await tgRequest('getUpdates', { offset: lastUpdateOffset });
        if (data && data.ok && Array.isArray(data.result)) {
            for (const item of data.result) {
                lastUpdateOffset = Math.max(lastUpdateOffset, item.update_id + 1);
                const msg = item.message || item.my_chat_member;
                if (msg && msg.chat && msg.chat.id) {
                    cachedChatId = String(msg.chat.id);
                }
            }
        }
    } catch (err) {
        console.error('[Telegram] getUpdates error:', err.message);
    }

    return cachedChatId;
}

async function sendTelegramMessage(text, chatIdOverride) {
    if (!getBotToken()) return false;

    const chatId = chatIdOverride || (await resolveChatId());
    if (!chatId) {
        console.log('[Telegram] Send /start to your bot once so it detects your chat ID.');
        return false;
    }

    try {
        await tgRequest('sendMessage', { chat_id: chatId, text });
        return true;
    } catch (err) {
        console.error('[Telegram] sendMessage error:', err.message);
        return false;
    }
}

async function handleBotCommands() {
    if (!getBotToken()) return;

    try {
        const data = await tgRequest('getUpdates', {
            offset: lastUpdateOffset,
            timeout: 0
        });

        if (!data || !data.ok || !Array.isArray(data.result)) return;

        for (const update of data.result) {
            lastUpdateOffset = update.update_id + 1;
            const msg = update.message;
            if (!msg || !msg.text || !msg.chat) continue;

            const chatId = String(msg.chat.id);
            if (!cachedChatId) cachedChatId = chatId;

            const cmd = msg.text.trim().split(' ')[0].toLowerCase();
            const store = db.readDb();

            if (cmd === '/start') {
                await sendTelegramMessage(
                    'Memora Bot is ready!\nSite: https://seif796.github.io/memora/\n\nCommands:\n/stats - Users & tasks count\n/tasks - Latest tasks',
                    chatId
                );
            } else if (cmd === '/stats') {
                const doneCount = store.tasks.filter((t) => t.done).length;
                await sendTelegramMessage(
                    `Memora Stats:\nUsers: ${store.users.length}\nTasks: ${store.tasks.length} (${doneCount} done)`,
                    chatId
                );
            } else if (cmd === '/tasks') {
                if (store.tasks.length === 0) {
                    await sendTelegramMessage('No tasks yet.', chatId);
                } else {
                    const lines = store.tasks.slice(0, 10).map((t, i) => {
                        const status = t.done ? '[Done]' : '[Active]';
                        const place = t.placeName ? ` (${t.placeName})` : '';
                        return `${i + 1}. ${status} ${t.title}${place}`;
                    });
                    await sendTelegramMessage(`Latest Tasks:\n${lines.join('\n')}`, chatId);
                }
            }
        }
    } catch {
        // Ignore transient network errors during polling
    }
}

function initTelegramBot() {
    if (!getBotToken()) return;
    console.log('[Telegram] Bot polling started.');
    handleBotCommands();
    setInterval(handleBotCommands, 5000);
}

module.exports = {
    initTelegramBot,
    sendTelegramMessage
};
