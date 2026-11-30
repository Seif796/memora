const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFile } = require('node:child_process');
const db = require(path.join(__dirname, 'db.js'));

const CHAT_ID_FILE = path.join(__dirname, 'Secert', 'chat-id.txt');
const UPDATED_FLAG_FILE = path.join(__dirname, 'Secert', 'just-updated.txt');
const WELCOME_ONCE_FILE = path.join(__dirname, 'Secert', 'welcome-sent.txt');
const RX_SOURCE_FILE = path.join(__dirname, 'Secert', 'receive-source.txt');

let cachedChatId = process.env.TELEGRAM_CHAT_ID || (fs.existsSync(CHAT_ID_FILE) ? fs.readFileSync(CHAT_ID_FILE, 'utf8').trim() : '');
let lastUpdateOffset = 0;
let isPolling = false;
const deviceApprovals = new Map();

function saveChatId(id) {
    cachedChatId = String(id).trim();
    try {
        fs.mkdirSync(path.dirname(CHAT_ID_FILE), { recursive: true });
        fs.writeFileSync(CHAT_ID_FILE, cachedChatId, 'utf8');
    } catch {}
}

function saveReceiveSource(source) {
    try {
        fs.mkdirSync(path.dirname(RX_SOURCE_FILE), { recursive: true });
        fs.writeFileSync(RX_SOURCE_FILE, source, 'utf8');
    } catch {}
}

function getReceiveSource() {
    try {
        if (fs.existsSync(RX_SOURCE_FILE)) {
            const val = fs.readFileSync(RX_SOURCE_FILE, 'utf8').trim();
            if (val === 'github' || val === 'phone') return val;
        }
    } catch {}
    return 'github';
}

function getBotToken() {
    return process.env.TELEGRAM_BOT_TOKEN || '';
}

async function tgRequest(method, payload, timeoutMs = 8000) {
    const token = getBotToken();
    if (!token) return null;

    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {}),
        signal: AbortSignal.timeout(timeoutMs)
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
                    saveChatId(msg.chat.id);
                }
            }
        }
    } catch (err) {
        console.error('[Telegram] getUpdates error:', err.message);
    }

    return cachedChatId;
}

async function sendTelegramMessage(text, chatIdOverride, extraPayload) {
    if (!getBotToken()) return null;

    const chatId = chatIdOverride || (await resolveChatId());
    if (!chatId) {
        console.log('[Telegram] Send /start to your bot once so it detects your chat ID.');
        return null;
    }

    try {
        return await tgRequest('sendMessage', {
            chat_id: chatId,
            text,
            ...(extraPayload || {})
        });
    } catch (err) {
        console.error('[Telegram] sendMessage error:', err.message);
        return null;
    }
}

async function sendDeviceApprovalRequest(requestId, deviceName, userName, chatIdOverride) {
    deviceApprovals.set(requestId, {
        status: 'pending',
        deviceName,
        userName,
        createdAt: Date.now()
    });

    const text = [
        'Memora Device Access Request',
        `Device: ${deviceName}`,
        `Windows User: ${userName}`,
        'Do you approve opening Memora on this device?'
    ].join('\n');

    const res = await sendTelegramMessage(text, chatIdOverride || null, {
        reply_markup: {
            inline_keyboard: [
                [
                    { text: 'Approve', callback_data: `approve:${requestId}` },
                    { text: 'Deny', callback_data: `deny:${requestId}` }
                ]
            ]
        }
    });

    if (!res || !res.ok) {
        throw new Error('Could not send Telegram approval. Send /start or /check to your bot.');
    }
}

function getDeviceApprovalStatus(requestId) {
    const entry = deviceApprovals.get(requestId);
    return entry ? entry.status : 'pending';
}

async function handleBotCommands() {
    if (!getBotToken() || isPolling) return;
    isPolling = true;

    try {
        const data = await tgRequest('getUpdates', {
            offset: lastUpdateOffset,
            timeout: 20,
            allowed_updates: ['message', 'callback_query']
        }, 25000);

        if (!data || !data.ok || !Array.isArray(data.result)) return;

        for (const update of data.result) {
            lastUpdateOffset = update.update_id + 1;

            if (update.callback_query) {
                const cb = update.callback_query;
                const payload = String(cb.data || '');
                const [action, value] = payload.split(':');

                try {
                    if (value && (action === 'approve' || action === 'deny')) {
                        const status = action === 'approve' ? 'approved' : 'denied';
                        const existing = deviceApprovals.get(value) || {};
                        deviceApprovals.set(value, { ...existing, status });

                        await tgRequest('answerCallbackQuery', {
                            callback_query_id: cb.id,
                            text: status === 'approved' ? 'Device Approved!' : 'Device Denied!'
                        }).catch(() => {});

                        if (cb.message && cb.message.chat) {
                            await tgRequest('editMessageText', {
                                chat_id: cb.message.chat.id,
                                message_id: cb.message.message_id,
                                text: `${cb.message.text}\n\nDecision: ${status.toUpperCase()}`
                            }).catch(() => {});
                        }
                    } else if (action === 'rxmode' && (value === 'github' || value === 'phone')) {
                        saveReceiveSource(value);
                        const label = value === 'github' ? 'GitHub' : 'Server Mobile';

                        await tgRequest('answerCallbackQuery', {
                            callback_query_id: cb.id,
                            text: `Selected: ${label}`
                        }).catch(() => {});

                        if (cb.message && cb.message.chat) {
                            await tgRequest('editMessageText', {
                                chat_id: cb.message.chat.id,
                                message_id: cb.message.message_id,
                                text: `Receive Source Selected: ${label}\nNow run Start-Laptop-Receiver.bat on your laptop and press Enter to confirm.`
                            }).catch(() => {});
                        }
                    } else {
                        await tgRequest('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
                    }
                } catch {}
                continue;
            }

            const msg = update.message;
            if (!msg || !msg.text || !msg.chat) continue;

            const chatId = String(msg.chat.id);
            if (!cachedChatId) saveChatId(chatId);

            const cmd = msg.text.trim().split(' ')[0].toLowerCase();
            const store = db.readDb();

            if (cmd === '/start') {
                saveChatId(chatId);
                await sendTelegramMessage(
                    `Memora Bot is ready!\nYour Chat ID: ${chatId}\nSite: https://seif796.github.io/memora/\n\nCommands:\n/check - Check pending device approvals\n/receive - Choose GitHub or Server Mobile\n/stats - Users & tasks count\n/tasks - Latest tasks\n/update - Update & restart server\n/restart - Restart server`,
                    chatId
                );
            } else if (cmd === '/check') {
                saveChatId(chatId);
                const pendingList = [];
                for (const [reqId, info] of deviceApprovals.entries()) {
                    if (info.status === 'pending') pendingList.push({ reqId, ...info });
                }

                if (pendingList.length === 0) {
                    await sendTelegramMessage('No pending device approval requests right now.', chatId);
                } else {
                    for (const item of pendingList) {
                        await sendDeviceApprovalRequest(item.reqId, item.deviceName, item.userName, chatId);
                    }
                }
            } else if (cmd === '/receive' || cmd === '/recive') {
                await sendTelegramMessage(
                    'Where do you want to pull files from on your laptop?',
                    chatId,
                    {
                        reply_markup: {
                            inline_keyboard: [
                                [
                                    { text: 'GitHub', callback_data: 'rxmode:github' },
                                    { text: 'Server Mobile', callback_data: 'rxmode:phone' }
                                ]
                            ]
                        }
                    }
                );
            } else if (cmd === '/restart') {
                await sendTelegramMessage('Restarting server now...', chatId);
                try {
                    fs.mkdirSync(path.dirname(UPDATED_FLAG_FILE), { recursive: true });
                    fs.writeFileSync(UPDATED_FLAG_FILE, `${chatId}|restarted`, 'utf8');
                } catch {}
                await tgRequest('getUpdates', { offset: lastUpdateOffset, timeout: 0 }).catch(() => {});
                setTimeout(() => process.exit(42), 500);
            } else if (cmd === '/update') {
                await sendTelegramMessage('Checking and downloading all new files from GitHub...', chatId);
                try {
                    const tmp = path.join(os.tmpdir(), `memora-upd-${Date.now()}.tar.gz`);
                    const res = await fetch(`https://github.com/Seif796/memora/archive/refs/heads/main.tar.gz?t=${Date.now()}`);
                    if (!res.ok) throw new Error('Failed to download archive');
                    fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));

                    const listOut = await new Promise((resolve, reject) => {
                        execFile('tar', ['-tzf', tmp], (e, stdout) => (e ? reject(e) : resolve(stdout || '')));
                    });

                    await new Promise((resolve, reject) => {
                        execFile('tar', ['-xzf', tmp, '--strip-components=1', '-C', __dirname], (e) => (e ? reject(e) : resolve()));
                    });
                    fs.unlink(tmp, () => {});

                    let ver = '';
                    try {
                        ver = JSON.parse(fs.readFileSync(path.join(__dirname, 'version.json'), 'utf8')).version;
                    } catch {}

                    const fileNames = listOut
                        .split(/\r?\n/)
                        .map((f) => f.replace(/^memora-main\//, ''))
                        .filter((f) => f && !f.endsWith('/'))
                        .slice(0, 20);

                    await sendTelegramMessage(
                        `Updated to v${ver || 'latest'}!\nFiles synced (${fileNames.length}):\n${fileNames.join('\n')}\n\nRestarting server now...`,
                        chatId
                    );
                    try {
                        fs.mkdirSync(path.dirname(UPDATED_FLAG_FILE), { recursive: true });
                        fs.writeFileSync(UPDATED_FLAG_FILE, `${chatId}|${ver || 'latest'}`, 'utf8');
                    } catch {}
                    await tgRequest('getUpdates', { offset: lastUpdateOffset, timeout: 0 }).catch(() => {});
                    setTimeout(() => process.exit(42), 500);
                } catch (err) {
                    await sendTelegramMessage(`Update failed: ${err.message}`, chatId);
                }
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
    } finally {
        isPolling = false;
    }
}

function initTelegramBot() {
    if (!getBotToken()) return;
    console.log('[Telegram] Bot polling started.');
    if (fs.existsSync(UPDATED_FLAG_FILE)) {
        try {
            const raw = fs.readFileSync(UPDATED_FLAG_FILE, 'utf8').trim();
            fs.unlinkSync(UPDATED_FLAG_FILE);
            const [targetChat, ver] = raw.split('|');
            if (targetChat) {
                sendTelegramMessage(`أنا خلصت! السيرفر اشتغل تاني وجاهز (v${ver || 'latest'})`, targetChat).catch(() => {});
            }
        } catch {}
    }
    if (!fs.existsSync(WELCOME_ONCE_FILE)) {
        try {
            fs.mkdirSync(path.dirname(WELCOME_ONCE_FILE), { recursive: true });
            fs.writeFileSync(WELCOME_ONCE_FILE, 'sent', 'utf8');
            sendTelegramMessage('أهلاً! المشروع شغال دلوقتي').catch(() => {});
        } catch {}
    }
    handleBotCommands();
    setInterval(handleBotCommands, 300);
}

module.exports = {
    initTelegramBot,
    sendTelegramMessage,
    sendDeviceApprovalRequest,
    getDeviceApprovalStatus,
    getReceiveSource
};
