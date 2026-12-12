const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFile } = require('node:child_process');
const db = require(path.join(__dirname, 'db.js'));
const { hashPassword } = require(path.join(__dirname, 'password.js'));

const CHAT_ID_FILE = path.join(__dirname, 'Secert', 'chat-id.txt');
const UPDATED_FLAG_FILE = path.join(__dirname, 'Secert', 'just-updated.txt');
const WELCOME_ONCE_FILE = path.join(__dirname, 'Secert', 'welcome-sent.txt');
const RX_SOURCE_FILE = path.join(__dirname, 'Secert', 'receive-source.txt');
const crypto = require('node:crypto');
// The APKs the app updates itself from live here, next to the server.
const RELEASES_DIR = path.join(__dirname, 'releases');
const BRANDING_DIR = path.join(__dirname, 'Secert', 'branding');
const BRANDING_FILE = path.join(BRANDING_DIR, 'logo.png');

// Settings the panel can flip live in Secert/.env, the same file the server reads.
function readEnvFile() {
    const file = path.join(__dirname, 'Secert', '.env');
    const out = {};
    try {
        for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) continue;
            const at = trimmed.indexOf('=');
            if (at === -1) continue;
            out[trimmed.slice(0, at).trim()] = trimmed.slice(at + 1).trim();
        }
    } catch {}
    return out;
}

function writeEnvValue(key, value) {
    const file = path.join(__dirname, 'Secert', '.env');
    const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/) : [];
    const kept = lines.filter((line) => !new RegExp(`^\\s*${key}\\s*=`).test(line));
    kept.push(`${key}=${value}`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, kept.join('\n'), 'utf8');
    process.env[key] = String(value);
}

function saveBrandingImage(buffer) {
    fs.mkdirSync(BRANDING_DIR, { recursive: true });
    fs.writeFileSync(BRANDING_FILE, buffer);
    return BRANDING_FILE;
}

function brandingStamp() {
    try {
        return String(fs.statSync(BRANDING_FILE).mtimeMs);
    } catch {
        return '';
    }
}
const GH_REPO = 'Seif796/memora';

// TELEGRAM_CHAT_ID can arrive after this file loads (server.js reads Secert/.env), so the
// chat id is looked up when it is needed instead of once at require time. Reading it too
// early left a clean install with no chat at all: every send was a silent no-op.
let cachedChatId = '';
function readChatId() {
    if (cachedChatId) return cachedChatId;
    const fromEnv = String(process.env.TELEGRAM_CHAT_ID || '').trim();
    if (fromEnv) {
        cachedChatId = fromEnv;
        // Keep Secert/chat-id.txt in step with .env, so the bot and the panel agree on
        // which chat is his. An install that already has the file keeps working either way.
        try {
            const onDisk = fs.existsSync(CHAT_ID_FILE) ? fs.readFileSync(CHAT_ID_FILE, 'utf8').trim() : '';
            if (onDisk !== cachedChatId) {
                fs.mkdirSync(path.dirname(CHAT_ID_FILE), { recursive: true });
                fs.writeFileSync(CHAT_ID_FILE, cachedChatId, 'utf8');
            }
        } catch {}
        return cachedChatId;
    }
    try {
        cachedChatId = fs.readFileSync(CHAT_ID_FILE, 'utf8').trim();
    } catch {}
    return cachedChatId;
}
let lastUpdateOffset = 0;
let isPolling = false;
let botInitialized = false;
const processedUpdateIds = new Set();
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
    return readChatId();
}

async function ensureAuthorizedChat(chatId) {
    const id = String(chatId || '').trim();
    if (!readChatId()) {
        await sendTelegramMessage(
            `TELEGRAM_CHAT_ID is not set.\nYour Chat ID is: ${id}\nAdd TELEGRAM_CHAT_ID=${id} to Secert/.env to authorize this chat.`,
            id
        );
        return false;
    }
    if (readChatId() !== id) {
        await sendTelegramMessage('Unauthorized.', id);
        return false;
    }
    return true;
}

// Telegram answers HTTP 200 even when it refuses a message, with {ok:false, description}.
// Treating that object as success is how a refused send looked delivered: the laptop said
// "code sent" and nothing ever arrived. Every answer is checked, and the reason is kept.
let lastSend = { ok: false, error: '', chat: '', messageId: 0, at: 0 };
function getLastSend() {
    return Object.assign({}, lastSend);
}

async function sendTelegramMessage(text, chatIdOverride, extraPayload) {
    const token = getBotToken();
    if (!token) {
        lastSend = { ok: false, error: 'مفيش توكن للبوت في الإعدادات (TELEGRAM_BOT_TOKEN).', chat: '', messageId: 0, at: Date.now() };
        console.error('[Telegram] no bot token');
        return null;
    }

    const chatId = chatIdOverride || (await resolveChatId());
    if (!chatId) {
        lastSend = { ok: false, error: 'مفيش شات متسجل. ابعت /start للبوت مرة واحدة.', chat: '', messageId: 0, at: Date.now() };
        console.log('[Telegram] Send /start to your bot once so it detects your chat ID.');
        return null;
    }

    try {
        const result = await tgRequest('sendMessage', {
            chat_id: chatId,
            text,
            ...(extraPayload || {})
        });
        if (!result || result.ok !== true) {
            const why = (result && result.description) || 'تيليجرام مردّش على الرسالة.';
            lastSend = { ok: false, error: why, chat: String(chatId), messageId: 0, at: Date.now() };
            console.error('[Telegram] sendMessage refused:', why);
            return null;
        }
        lastSend = {
            ok: true,
            error: '',
            chat: String(chatId),
            messageId: Number((result.result && result.result.message_id) || 0),
            at: Date.now()
        };
        return result;
    } catch (err) {
        lastSend = { ok: false, error: String((err && err.message) || err), chat: String(chatId), messageId: 0, at: Date.now() };
        console.error('[Telegram] sendMessage error:', err.message);
        return null;
    }
}

async function sendDeviceApprovalRequest(requestId, deviceName, userName, chatIdOverride, extra) {
    const folder = String((extra && extra.folder) || '').slice(0, 200);
    const ip = String((extra && extra.ip) || '').slice(0, 100);
    deviceApprovals.set(requestId, {
        status: 'pending',
        deviceName,
        userName,
        folder,
        ip,
        createdAt: Date.now()
    });

    const text = [
        'Memora Device Access Request',
        folder ? `Someone wants to open: ${folder}` : 'Someone wants to open Memora',
        ip ? `IP: ${ip}` : '',
        `Device: ${deviceName}`,
        `Windows User: ${userName}`,
        'Do you approve?'
    ].filter(Boolean).join('\n');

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
    if (!entry) return 'pending';
    // A request nobody answered within 3 minutes counts as denied.
    if (entry.status === 'pending' && entry.createdAt && Date.now() - entry.createdAt > 180000) {
        entry.status = 'denied';
    }
    return entry.status;
}

// The laptop's way in: the bot shows one button, and tapping it is what hands over the four
// digits. The server owns the codes, so it registers the provider here.
let pairCodeProvider = null;
function setPairCodeProvider(fn) {
    pairCodeProvider = typeof fn === 'function' ? fn : null;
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
            lastUpdateOffset = Math.max(lastUpdateOffset, update.update_id + 1);
            if (processedUpdateIds.has(update.update_id)) continue;
            processedUpdateIds.add(update.update_id);
            if (processedUpdateIds.size > 500) {
                const firstId = processedUpdateIds.values().next().value;
                processedUpdateIds.delete(firstId);
            }

            if (update.callback_query) {
                const cb = update.callback_query;
                const cbChatId = cb.message && cb.message.chat ? String(cb.message.chat.id) : '';
                if (!cbChatId || !(await ensureAuthorizedChat(cbChatId))) {
                    await tgRequest('answerCallbackQuery', { callback_query_id: cb.id, text: 'Unauthorized.' }).catch(() => {});
                    continue;
                }
                const payload = String(cb.data || '');
                // Keep the rest of the payload intact: some buttons carry two fields,
                // like set:signup:on or deluser:yes:u2.
                const [action, ...payloadRest] = payload.split(':');
                const value = payloadRest.join(':');

                try {
                    if (value && (action === 'approve' || action === 'deny')) {
                        const status = action === 'approve' ? 'approved' : 'denied';
                        const existing = deviceApprovals.get(value);
                        if (!existing || existing.status !== 'pending') {
                            await tgRequest('answerCallbackQuery', { callback_query_id: cb.id, text: 'Request expired or already answered.' }).catch(() => {});
                            continue;
                        }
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
                                text: `Receive Source Selected: ${label}\nNow run 1-Start-Memora.bat (Option 2) on your laptop and press Enter to confirm.`
                            }).catch(() => {});
                        }
                    } else if (action === 'brand' && value === 'reset') {
                        try { fs.unlinkSync(BRANDING_FILE); } catch {}
                        await tgRequest('answerCallbackQuery', { callback_query_id: cb.id, text: 'رجّعت الأصلي' }).catch(() => {});
                        if (cb.message && cb.message.chat) {
                            await tgRequest('editMessageText', {
                                chat_id: cb.message.chat.id,
                                message_id: cb.message.message_id,
                                text: 'رجّعت اللوجو الأصلي.'
                            }).catch(() => {});
                        }
                    } else if (action === 'set' && value) {
                        const [key, state] = value.split(':');
                        const on = state === 'on';
                        if (key === 'signup') writeEnvValue('ALLOW_SIGNUP', on ? 'true' : 'false');
                        if (key === 'otp') writeEnvValue('REQUIRE_OTP', on ? 'true' : 'false');
                        const label = key === 'signup'
                            ? (on ? 'الحسابات الجديدة مسموحة' : 'الحسابات الجديدة مقفولة')
                            : (on ? 'كود التحقق مطلوب على تيليجرام' : 'كود التحقق مقفول');
                        await tgRequest('answerCallbackQuery', { callback_query_id: cb.id, text: label }).catch(() => {});
                        if (cb.message && cb.message.chat) {
                            await tgRequest('editMessageText', {
                                chat_id: cb.message.chat.id,
                                message_id: cb.message.message_id,
                                text: `تم: ${label}.`
                            }).catch(() => {});
                        }
                    } else if (action === 'deluser' && value) {
                        const [answer, id] = value.split(':');
                        if (answer === 'yes' && id) {
                            const data = db.readDb();
                            const user = (data.users || []).find((u) => String(u.id) === String(id));
                            data.users = (data.users || []).filter((u) => String(u.id) !== String(id));
                            data.sessions = (data.sessions || []).filter((session) => String(session.userId) !== String(id));
                            db.writeDb(data);
                            await tgRequest('answerCallbackQuery', { callback_query_id: cb.id, text: 'اتمسح' }).catch(() => {});
                            if (cb.message && cb.message.chat) {
                                await tgRequest('editMessageText', {
                                    chat_id: cb.message.chat.id,
                                    message_id: cb.message.message_id,
                                    text: user ? `اتمسح حساب ${user.username || user.email}.` : 'اتمسح.'
                                }).catch(() => {});
                            }
                        } else {
                            await tgRequest('answerCallbackQuery', { callback_query_id: cb.id, text: 'لغيت' }).catch(() => {});
                            if (cb.message && cb.message.chat) {
                                await tgRequest('editMessageText', {
                                    chat_id: cb.message.chat.id,
                                    message_id: cb.message.message_id,
                                    text: 'لغيت المسح.'
                                }).catch(() => {});
                            }
                        }
                    } else if (action === 'release' && value) {
                        const [answer, version] = value.split(':');
                        const chatId = cb.message && cb.message.chat ? String(cb.message.chat.id) : '';
                        await tgRequest('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
                        if (answer !== 'yes' || !version) {
                            if (chatId) await sendTelegramMessage('لغيت الإصدار.', chatId);
                            continue;
                        }
                        const token = process.env.GITHUB_TOKEN || readEnvFile().GITHUB_TOKEN || '';
                        if (!token) {
                            if (chatId) await sendTelegramMessage('مفيش توكن جيتهاب في .env.', chatId);
                            continue;
                        }
                        try {
                            let notes = '';
                            try { notes = JSON.parse(fs.readFileSync(path.join(__dirname, 'version.json'), 'utf8')).notes || ''; } catch {}
                            const res = await fetch(`https://api.github.com/repos/${GH_REPO}/releases`, {
                                method: 'POST',
                                headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
                                body: JSON.stringify({ tag_name: `v${version}`, name: `Memora ${version}`, body: notes, target_commitish: 'main', draft: false, prerelease: false }),
                                signal: AbortSignal.timeout(20000)
                            });
                            const data = await res.json();
                            if (!res.ok) throw new Error(data && data.message ? data.message : `GitHub ${res.status}`);
                            if (chatId) await sendTelegramMessage(`الإصدار v${version} اتعمل ✅\n${data.html_url}`, chatId);
                        } catch (err) {
                            if (chatId) await sendTelegramMessage(`مش قادر أعمل الإصدار: ${err.message}`, chatId);
                        }
                    } else if (action === 'invite' && value) {
                        const [verb, code] = value.split(':');
                        const invites = require('./invites');
                        if (verb === 'role' && (code === 'admin' || code === 'user')) {
                            const chatId = cb.message && cb.message.chat ? String(cb.message.chat.id) : '';
                            await tgRequest('answerCallbackQuery', { callback_query_id: cb.id, text: code === 'admin' ? 'أدمن' : 'مستخدم عادي' }).catch(() => {});
                            if (pendingInvite && pendingInvite.chatId === chatId && pendingInvite.step === 'role') {
                                await finishInvite(code, chatId);
                            } else {
                                await sendTelegramMessage('مفيش إنفيت مستني إجابة. اكتب /invite من الأول.', chatId);
                            }
                            continue;
                        }
                        if (verb !== 'revoke' || !code) {
                            await tgRequest('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
                            continue;
                        }
                        const result = invites.revokeInvite(code);
                        const text = result.ok
                            ? `اتلغى ${code}.`
                            : (result.reason === 'used' ? 'الكود ده اتستخدم خلاص.' : 'مش لاقي الكود ده.');
                        await tgRequest('answerCallbackQuery', { callback_query_id: cb.id, text: result.ok ? 'اتلغى' : 'مش عارف' }).catch(() => {});
                        if (cb.message && cb.message.chat) {
                            await tgRequest('editMessageText', {
                                chat_id: cb.message.chat.id,
                                message_id: cb.message.message_id,
                                text
                            }).catch(() => {});
                        }
                    } else if (action === 'paircode' && value) {
                        const answer = pairCodeProvider ? await pairCodeProvider(value).catch(() => null) : null;
                        if (!answer || !answer.ok) {
                            await tgRequest('answerCallbackQuery', {
                                callback_query_id: cb.id,
                                text: (answer && answer.error) || 'مش قادر أطلع الكود دلوقتي. جرّب «إنفيت» تاني من اللابتوب.'
                            }).catch(() => {});
                        } else {
                            await tgRequest('answerCallbackQuery', { callback_query_id: cb.id, text: 'بعتّلك الكود.' }).catch(() => {});
                            const chatId = cb.message && cb.message.chat ? String(cb.message.chat.id) : '';
                            await sendTelegramMessage(
                                'كود دخول Memora Control: ' + answer.code +
                                '\nصالح ٥ دقايق ومرة واحدة. اكتبه في شاشة الانتظار على اللابتوب.',
                                chatId || undefined
                            ).catch(() => {});
                        }
                    } else if (action === 'session' && value.startsWith('kill:')) {
                        const tag = value.slice('kill:'.length);
                        const killed = killSession(tag);
                        await tgRequest('answerCallbackQuery', {
                            callback_query_id: cb.id,
                            text: killed.ok ? 'اتقفلت' : 'مش موجودة خلاص'
                        }).catch(() => {});
                        const chatId = cb.message && cb.message.chat ? String(cb.message.chat.id) : '';
                        if (chatId) {
                            await sendTelegramMessage(
                                killed.ok
                                    ? `قفلت الجلسة ${tag}${killed.ip ? ' (' + killed.ip + ')' : ''}.`
                                    : 'الجلسة دي مش موجودة خلاص.',
                                chatId
                            );
                        }
                    } else if (action === 'menu' && value) {
                        await tgRequest('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
                        const chatId = cb.message && cb.message.chat ? String(cb.message.chat.id) : '';
                        if (chatId) {
                            await runTextCommand(`/${value}`, chatId);
                        }
                    } else {
                        await tgRequest('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
                    }
                } catch {}
                continue;
            }

            const msg = update.message;
            if (!msg || !msg.chat) continue;

            const chatId = String(msg.chat.id);
            if (!(await ensureAuthorizedChat(chatId))) continue;

            // Typing the phrase he already says out loud must work the same as tapping the
            // button. Silence here reads as a dead bot, so every answer is spoken.
            const typed = String(msg.text || '').trim();
            const wantsCode = /^\/?(paircode|pair|code)$/i.test(typed)
                || /كود\s*الدخول|كود\s*دخول|هات\s*الكود|هات\s*كود/.test(typed);
            if (wantsCode) {
                const answer = pairCodeProvider ? await pairCodeProvider('').catch(() => null) : null;
                if (answer && answer.ok) {
                    await sendTelegramMessage(
                        'كود دخول Memora Control: ' + answer.code +
                        '\nصالح ٥ دقايق ومرة واحدة. اكتبه في شاشة الانتظار على اللابتوب.',
                        chatId
                    ).catch(() => {});
                } else {
                    await sendTelegramMessage(
                        (answer && answer.error) || 'مفيش لابتوب طالب يدخل دلوقتي. على اللابتوب دوس «إنفيت» وأنا هبعتلك الزرار.',
                        chatId
                    ).catch(() => {});
                }
                continue;
            }

            // A photo from the owner becomes the app's logo. Reversible with one tap.
            if (msg.photo && msg.photo.length) {
                const ownerChat = typeof isOwnerChat === 'function' ? isOwnerChat(chatId) : String(readChatId()) === String(chatId);
                if (!ownerChat) {
                    await sendTelegramMessage('الصور للمالك بس.', chatId);
                    continue;
                }
                try {
                    const best = msg.photo[msg.photo.length - 1];
                    const fileInfo = await tgRequest('getFile', { file_id: best.file_id });
                    if (fileInfo && fileInfo.ok && fileInfo.result && fileInfo.result.file_path) {
                        const fileUrl = `https://api.telegram.org/file/bot${getBotToken()}/${fileInfo.result.file_path}`;
                        const dl = await fetch(fileUrl, { signal: AbortSignal.timeout(60000) });
                        if (dl.ok) {
                            saveBrandingImage(Buffer.from(await dl.arrayBuffer()));
                            await sendTelegramMessage('اللوجو اتغيّر ✅ التطبيق هيعرضه من أول ما يفتح.', chatId, {
                                reply_markup: { inline_keyboard: [[{ text: 'رجّع اللوجو الأصلي', callback_data: 'brand:reset' }]] }
                            });
                        } else {
                            await sendTelegramMessage(`مش عارف أنزّل الصورة (${dl.status}).`, chatId);
                        }
                    }
                } catch (err) {
                    await sendTelegramMessage(`الصورة مرفوضة: ${err.message}`, chatId);
                }
                continue;
            }

            // Save any document sent directly to the bot into Receive/
            if (msg.document && msg.document.file_id) {
                const safeName = path.basename(msg.document.file_name || `file_${Date.now()}`);
                const isApk = /\.apk$/i.test(safeName);
                const ownerChat = typeof isOwnerChat === 'function' ? isOwnerChat(chatId) : String(readChatId()) === String(chatId);
                try {
                    const fileInfo = await tgRequest('getFile', { file_id: msg.document.file_id });
                    if (fileInfo && fileInfo.ok && fileInfo.result && fileInfo.result.file_path) {
                        const fileUrl = `https://api.telegram.org/file/bot${getBotToken()}/${fileInfo.result.file_path}`;
                        const dl = await fetch(fileUrl, { signal: AbortSignal.timeout(120000) });
                        if (dl.ok) {
                            const buffer = Buffer.from(await dl.arrayBuffer());
                            const found = /(\d+\.\d+\.\d+)/.exec(safeName);
                            if (isApk && ownerChat) {
                                const notes = String(msg.caption || '').slice(0, 600);
                                if (!found) {
                                    pendingUpdateChat = { chatId, buffer, notes };
                                    await sendTelegramMessage(
                                        `استلمت "${safeName}". ابعتلي رقم الإصدار بس (مثال 2.5.2) وأنا أرفعه على السيرفر.`,
                                        chatId
                                    );
                                } else {
                                    const meta = publishApk(buffer, found[1], notes);
                                    await sendTelegramMessage(
                                        `قشطة ✅\nنزّلت v${meta.version} على السيرفر. التطبيق هيلاقيها لوحده في خلال ثواني.`,
                                        chatId
                                    );
                                }
                            } else {
                                const rxDir = path.join(__dirname, 'Receive');
                                fs.mkdirSync(rxDir, { recursive: true });
                                fs.writeFileSync(path.join(rxDir, safeName), buffer);
                                await sendTelegramMessage(`Saved "${safeName}" into Receive/!`, chatId);
                            }
                        }
                    }
                } catch (err) {
                    await sendTelegramMessage(`Could not save file: ${err.message}`, chatId);
                }
                continue;
            }

            if (!msg.text) continue;
            await runTextCommand(msg.text.trim(), chatId);
        }
    } catch {
        // Ignore transient network errors during polling
    } finally {
        isPolling = false;
    }
}

// ---- blocked IPs (stored in the database, so they survive a restart) ----
function activeBlocks() {
    const store = db.readDb();
    const now = Date.now();
    return (Array.isArray(store.blockedIps) ? store.blockedIps : [])
        .filter((b) => b && b.ip && (b.permanent || !b.expiresAt || Number(b.expiresAt) > now))
        .sort((a, b) => (Number(a.blockedAt) || 0) - (Number(b.blockedAt) || 0));
}

function saveBlocks(list) {
    const store = db.readDb();
    store.blockedIps = list;
    db.writeDb(store);
}

function blockTimeLeft(entry) {
    if (!entry || entry.permanent || !entry.expiresAt) return 'permanent';
    const ms = Number(entry.expiresAt) - Date.now();
    if (ms <= 0) return 'expired';
    const mins = Math.ceil(ms / 60000);
    return mins >= 60 ? Math.round(mins / 60) + 'h left' : mins + ' min left';
}

// ---- app updates: GitHub -> this phone -------------------------------------
// "ارفع الأبديت" looks at GitHub for a newer APK than the one published here, pulls it down
// and publishes it into releases/, which is the folder the app updates itself from.
let pendingUpdateChat = null;
// /invite asks its questions one line at a time; this is the conversation in progress.
let pendingInvite = null;

function normArabic(value) {
    return String(value || '')
        .toLowerCase()
        .replace(/[\u064B-\u0652\u0640]/g, '')
        .replace(/[إأآا]/g, 'ا')
        .replace(/[ىي]/g, 'ي')
        .replace(/ة/g, 'ه')
        .replace(/\s+/g, ' ')
        .trim();
}

function versionParts(value) {
    return String(value || '0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
}

function versionNewer(candidate, current) {
    const a = versionParts(candidate);
    const b = versionParts(current);
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i++) {
        const x = a[i] || 0;
        const y = b[i] || 0;
        if (x > y) return true;
        if (x < y) return false;
    }
    return false;
}

function currentPublishedVersion() {
    let best = '0.0.0';
    try {
        const meta = JSON.parse(fs.readFileSync(path.join(RELEASES_DIR, 'latest.json'), 'utf8'));
        if (meta && meta.version) best = String(meta.version);
    } catch {}
    try {
        for (const file of fs.readdirSync(RELEASES_DIR)) {
            const found = /^memora-(\d+\.\d+\.\d+)\.apk$/i.exec(file);
            if (found && versionNewer(found[1], best)) best = found[1];
        }
    } catch {}
    return best;
}

function normalizeVersion(value) {
    const raw = String(value || '').replace(/^v/i, '').trim();
    if (!/^\d+(\.\d+){0,2}$/.test(raw)) return '';
    const parts = raw.split('.');
    while (parts.length < 3) parts.push('0');
    return parts.slice(0, 3).join('.');
}

function publishApk(buffer, version, notes) {
    const ver = normalizeVersion(version);
    if (!ver) throw new Error('version must look like 2.5.2');
    fs.mkdirSync(RELEASES_DIR, { recursive: true });
    const fileName = `Memora-${ver}.apk`;
    fs.writeFileSync(path.join(RELEASES_DIR, fileName), buffer);
    const meta = {
        version: ver,
        fileName,
        size: buffer.length,
        sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
        notes: String(notes || '').slice(0, 800),
        publishedAt: new Date().toISOString()
    };
    fs.writeFileSync(path.join(RELEASES_DIR, 'latest.json'), JSON.stringify(meta, null, 2), 'utf8');
    // keep the three newest APKs only
    try {
        const apks = fs.readdirSync(RELEASES_DIR)
            .filter((f) => /^memora-\d+\.\d+\.\d+\.apk$/i.test(f))
            .map((f) => ({ f, v: /^memora-(\d+\.\d+\.\d+)\.apk$/i.exec(f)[1] }))
            .sort((a, b) => (versionNewer(a.v, b.v) ? -1 : 1));
        apks.slice(3).forEach((item) => {
            try { fs.unlinkSync(path.join(RELEASES_DIR, item.f)); } catch {}
        });
    } catch {}
    return meta;
}

// The newest real release on GitHub, whether or not it carries an APK. Interface-only
// releases (a tag whose files the app pulls into itself) have no APK asset, and they still
// count: the phone has to hear about those too.
async function fetchGithubRelease() {
    const res = await fetch(`https://api.github.com/repos/${GH_REPO}/releases?per_page=30`, {
        headers: { 'User-Agent': 'Memora', Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(20000)
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const list = await res.json();
    if (!Array.isArray(list)) throw new Error('GitHub sent something unexpected');
    let best = null;
    for (const release of list) {
        if (!release || release.draft || release.prerelease) continue;
        // Only a vX.Y.Z tag is a version. The Actions workflow publishes "v<run number>"
        // releases, and those must never be mistaken for one.
        const tagged = /^v?(\d+\.\d+\.\d+)$/.exec(String(release.tag_name || ''));
        if (!tagged) continue;
        const version = normalizeVersion(tagged[1]);
        if (!version) continue;
        if (best && !versionNewer(version, best.version)) continue;
        // Only a file named exactly Memora-x.y.z.apk counts as the APK for this version.
        let apk = null;
        for (const asset of (release.assets || [])) {
            const name = String(asset.name || '');
            const canonical = /^memora-(\d+\.\d+\.\d+)\.apk$/i.exec(name);
            if (!canonical) continue;
            if (normalizeVersion(canonical[1]) !== version) continue;
            apk = { url: asset.browser_download_url, name, size: asset.size || 0 };
        }
        best = {
            version,
            tag: String(release.tag_name || ''),
            apkUrl: apk ? apk.url : '',
            apkName: apk ? apk.name : '',
            apkSize: apk ? apk.size : 0,
            notes: String(release.body || release.name || '').slice(0, 600),
            publishedAt: release.published_at || ''
        };
    }
    return best;
}

async function fetchGithubApk() {
    const found = await fetchGithubRelease();
    if (!found || !found.apkUrl) return null;
    return {
        version: found.version,
        url: found.apkUrl,
        name: found.apkName,
        size: found.apkSize,
        notes: found.notes
    };
}

async function uploadUpdateFromGithub(chatId) {
    await sendTelegramMessage('بشوف على جيتهاب…', chatId);
    let found = null;
    try {
        found = await fetchGithubApk();
    } catch (err) {
        return await sendTelegramMessage(`مش قادر أوصل لجيتهاب: ${err.message}`, chatId);
    }
    const current = currentPublishedVersion();
    if (!found) {
        return await sendTelegramMessage(`مفيش\nمفيش أي APK على جيتهاب، واللي على السيرفر v${current}.`, chatId);
    }
    if (!versionNewer(found.version, current)) {
        return await sendTelegramMessage(`مفيش\nاللي على جيتهاب v${found.version} واللي على السيرفر v${current}.`, chatId);
    }
    try {
        const dl = await fetch(found.url, { signal: AbortSignal.timeout(120000) });
        if (!dl.ok) return await sendTelegramMessage(`جيتهاب رفض تنزيل الملف (${dl.status}).`, chatId);
        const buffer = Buffer.from(await dl.arrayBuffer());
        const meta = publishApk(buffer, found.version, found.notes);
        await sendTelegramMessage(
            `قشطة ✅\nنزّلت v${meta.version} (${(meta.size / 1048576).toFixed(1)} ميجا) وحطيتها على السيرفر.\nالتطبيق هيلاقيها لوحده في خلال ثواني.`,
            chatId
        );
    } catch (err) {
        await sendTelegramMessage(`التنزيل فشل: ${err.message}`, chatId);
    }
}

const IP_ARG_RE = /^(\d{1,3}\.){3}\d{1,3}$/;

// ---- Live sessions -------------------------------------------------------
// One row per token in the database: the address it came from, the app or browser that
// asked for it, how old it is, and a short tag so he can kill that one and leave the rest.
function sessionAge(ms) {
    if (ms == null || !Number.isFinite(ms)) return 'من غير تاريخ';
    const mins = Math.floor(ms / 60000);
    if (mins < 1) return 'دلوقتي';
    if (mins < 60) return `${mins} د`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours} س`;
    return `${Math.floor(hours / 24)} يوم`;
}

function liveSessions(store) {
    const now = Date.now();
    const devices = Array.isArray(store.devices) ? store.devices : [];
    return (Array.isArray(store.sessions) ? store.sessions : [])
        .filter((s) => s && s.token)
        .map((s) => {
            const created = Date.parse(s.createdAt || '');
            const device = s.deviceId ? devices.find((d) => d.deviceId === s.deviceId) : null;
            return {
                tag: db.sessionTag(s.token),
                token: s.token,
                createdAt: s.createdAt || '',
                ageMs: Number.isFinite(created) ? now - created : null,
                ip: String(s.ip || ''),
                ua: String(s.ua || ''),
                deviceId: String(s.deviceId || ''),
                deviceName: device ? String(device.name || device.deviceId || '') : '',
                via: String(s.via || '')
            };
        })
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

function killSession(tag) {
    const wanted = String(tag || '').trim().toLowerCase();
    if (!wanted) return { ok: false };
    const store = db.readDb();
    const target = (store.sessions || []).find((s) => s && s.token && db.sessionTag(s.token) === wanted);
    if (!target) return { ok: false };
    store.sessions = (store.sessions || []).filter((s) => s !== target);
    // A laptop he signs out is not locked out for good: it gets a fresh token the next time
    // it asks, so he can let it back in with one tap instead of a new invite.
    if (target.deviceId) {
        const device = (store.devices || []).find((d) => d.deviceId === target.deviceId);
        if (device) {
            device.token = '';
            device.tokenClaimed = false;
        }
    }
    db.writeDb(store);
    return { ok: true, ip: String(target.ip || ''), deviceId: String(target.deviceId || '') };
}

// A used invite should read like a time he recognises, not an ISO string.
function localWhen(iso) {
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return '؟';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getDate()}/${d.getMonth() + 1} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// One question at a time: the account name, then its password, then the role. The password
// is hashed the moment it arrives and the plain one is never kept.
async function inviteStep(text, chatId) {
    const p = pendingInvite;
    if (!p || p.chatId !== String(chatId)) return;
    const answer = String(text || '').trim();

    if (p.step === 'name') {
        const username = answer.replace(/\s+/g, ' ').trim();
        if (!/^[\p{L}\p{N}_.\-]{2,32}$/u.test(username)) {
            return await sendTelegramMessage('الاسم من ٢ لـ ٣٢ حرف: حروف أو أرقام أو _ . - ومفيش مسافات. اكتبه تاني.', chatId);
        }
        const store = db.readDb();
        if ((store.users || []).some((u) => String(u.username || '').trim().toLowerCase() === username.toLowerCase())) {
            return await sendTelegramMessage('الاسم ده محجوز على السيرفر. اكتب اسم تاني.', chatId);
        }
        p.username = username;
        p.step = 'password';
        return await sendTelegramMessage(
            `تمام، الحساب هيبقى "${username}".\n\n٢) الباسورد اللي عايزه للحساب (١٠ حروف على الأقل). امسح رسالتك دي بعد ما تبعتها لو عايز.`,
            chatId
        );
    }

    if (p.step === 'password') {
        if (answer.length < 10) {
            return await sendTelegramMessage('الباسورد لازم ١٠ حروف على الأقل. ابعت واحد تاني.', chatId);
        }
        p.passwordHash = hashPassword(answer);
        p.step = 'role';
        return await sendTelegramMessage(
            '٣) الحساب يبقى أدمن ولا مستخدم عادي؟',
            chatId,
            { reply_markup: { inline_keyboard: [[
                { text: 'مستخدم عادي', callback_data: 'invite:role:user' },
                { text: 'أدمن', callback_data: 'invite:role:admin' }
            ]] } }
        );
    }

    if (p.step === 'role') {
        const flat = normArabic(answer);
        if (/ادمن|admin/.test(flat)) return await finishInvite('admin', chatId);
        if (/عادي|مستخدم|user|لا|لأ/.test(flat)) return await finishInvite('user', chatId);
        return await sendTelegramMessage('قول «أدمن» أو «مستخدم عادي»، أو دوس على الزرار.', chatId);
    }
}

// Makes the account and its one-use code. The account is what the code opens; nothing is
// created when the code is used, only a session.
async function finishInvite(role, chatId) {
    const p = pendingInvite;
    if (!p || p.chatId !== String(chatId) || !p.username || !p.passwordHash) {
        pendingInvite = null;
        return await sendTelegramMessage('مفيش إنفيت مستني إجابة. اكتب /invite وابدأ من الأول.', chatId);
    }
    pendingInvite = null;
    const invites = require('./invites');
    const store = db.readDb();
    if (!Array.isArray(store.users)) store.users = [];

    const username = p.username;
    const wanted = username.toLowerCase();
    if (store.users.some((u) => String(u.username || '').trim().toLowerCase() === wanted)) {
        return await sendTelegramMessage('الاسم ده بقى محجوز في النص. اكتب /invite وابدأ باسم تاني.', chatId);
    }
    const slug = wanted.replace(/[^a-z0-9._-]/g, '') || 'guest';
    const taken = new Set(store.users.map((u) => String(u.email || '').trim().toLowerCase()));
    let email = `${slug}@invite.local`;
    let n = 1;
    while (taken.has(email)) email = `${slug}${++n}@invite.local`;

    const account = {
        id: Date.now(),
        username,
        email,
        phone: '',
        role: role === 'admin' ? 'admin' : 'user',
        passwordHash: p.passwordHash,
        createdAt: new Date().toISOString(),
        invitedBy: 'telegram'
    };
    store.users.push(account);
    db.writeDb(store);

    const entry = invites.createInvite({
        createdBy: String(chatId),
        role: account.role,
        username: account.username,
        email: account.email,
        userId: account.id,
        note: `bot:${account.username}`
    });
    if (!entry) {
        return await sendTelegramMessage(`الحساب "${account.username}" اتعمل، بس مش قادر أحفظ الكود. بص على Secert.`, chatId);
    }

    const hours = Math.max(1, Math.round((Date.parse(entry.expiresAt) - Date.now()) / 3600000));
    const text = `الحساب "${account.username}" جاهز${account.role === 'admin' ? ' كأدمن' : ' كمستخدم عادي'}.\n\nكود الإنفيت:\n${entry.code}\n\nبيدخل بيه واحد بس، وصالح ${hours} ساعة. اللي هياخده يفتح التطبيق، يدوس «عندي إنفيت»، ويلزق الكود.`;
    const sent = await sendTelegramMessage(text, chatId, {
        reply_markup: {
            inline_keyboard: [
                [{ text: 'نسخ الكود', copy_text: { text: entry.code } }],
                [{ text: 'إلغيه', callback_data: `invite:revoke:${entry.code}` }]
            ]
        }
    });
    if (!sent) {
        // An older Telegram client that refuses the copy button still gets the code.
        await sendTelegramMessage(
            `${text}\n\n(زرار النسخ مش شغال على النسخة دي من تيليجرام، فانسخ الكود من فوق.)`,
            chatId,
            { reply_markup: { inline_keyboard: [[{ text: 'إلغيه', callback_data: `invite:revoke:${entry.code}` }]] } }
        );
    }
}

async function runTextCommand(rawText, chatId) {
    const parts = rawText.trim().split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const arg = rawText.slice(parts[0].length).trim();
    const store = db.readDb();
    const ownChat = typeof isOwnerChat === "function" ? isOwnerChat(chatId) : String(readChatId()) === String(chatId);
    const OWNER_ONLY = ["/admin", "/backup", "/update", "/restart", "/receive", "/recive", "/check", "/adminre", "/link", "/people", "/remove", "/addall", "/publish", "/block", "/blocked", "/blocks", "/unblock", "/unbind", "/sessions", "/killsession", "/invite", "/invites"];
    if (!ownChat && OWNER_ONLY.indexOf(cmd) > -1) return await sendTelegramMessage("الأمر ده للمالك بس.", chatId);

    // An /invite conversation is running: the next lines are its answers, not commands.
    if (pendingInvite && pendingInvite.chatId === chatId) {
        const flatAnswer = normArabic(rawText.trim());
        if (cmd === '/cancel' || /^(الغاء|cancel|بلاش|لأ خلاص)$/.test(flatAnswer)) {
            pendingInvite = null;
            return await sendTelegramMessage('اتلغى الإنفيت، ومفيش حاجة اتعملت.', chatId);
        }
        if (!cmd.startsWith('/')) return await inviteStep(rawText.trim(), chatId);
        // He typed another command: drop the conversation and let the command run.
        pendingInvite = null;
    }

    // "ارفع الأبديت" / "نزل التحديث" - pull the newest APK from GitHub onto this phone.
    const flat = normArabic(rawText);
    if (/(ارفع|نزل|حمل|جيب|هات|update|upload)/.test(flat) && /(ابديت|تحديث|ابلكيشن|تطبيق|apk|update)/.test(flat) && !/^\/update\b/.test(cmd)) {
        if (!ownChat) return await sendTelegramMessage("الأمر ده للمالك بس.", chatId);
        return await uploadUpdateFromGithub(chatId);
    }

    // A bare version number answers "which version is this APK?"
    if (pendingUpdateChat && pendingUpdateChat.chatId === chatId && /^\d+\.\d+\.\d+$/.test(arg || rawText.trim())) {
        const ver = (arg || rawText.trim()).trim();
        const held = pendingUpdateChat;
        pendingUpdateChat = null;
        try {
            const meta = publishApk(held.buffer, ver, held.notes);
            return await sendTelegramMessage(`قشطة ✅\nنزّلت v${meta.version} على السيرفر. التطبيق هيلاقيها لوحده في خلال ثواني.`, chatId);
        } catch (err) {
            return await sendTelegramMessage(`مش عارف أرفع الملف: ${err.message}`, chatId);
        }
    }

    if (cmd === '/start' || cmd === '/menu') {
        await sendTelegramMessage(
            `Memora Bot Control Menu (Chat ID: ${chatId})\nText Commands:\n/addtask <title> - Add a task\n/done <number> - Mark task done\n/backup - Download DB backup\n/status - Server health & uptime\n/blocked - Blocked IPs\n/block <ip> [minutes] - Block an IP\n/unblock <number|all> - Unblock\n/unbind - Addresses bound to accounts\n/sessions - What is signed in right now (IP, app, age)\n/killsession <number> - Sign one of them out\n/apk - Pull the newest APK from GitHub onto this phone\n/logo - Show or change the app logo (send a photo)\n/settings - Control panel: signup, OTP, logo, users, release\n/people - List accounts\n/deluser <email> - Delete an account (asks first)\n/release - Make a GitHub release (asks first)\n\nOr just say: ارفع الأبديت`,
            chatId,
            {
                reply_markup: {
                    inline_keyboard: [
                        [
                            { text: 'لوحة التحكم', callback_data: 'menu:settings' },
                            { text: 'اللوجو', callback_data: 'menu:logo' }
                        ],
                        [
                            { text: 'إنفيت جديد', callback_data: 'menu:invite' },
                            { text: 'المستخدمين', callback_data: 'menu:people' }
                        ],
                        [
                            { text: 'اعمل إصدار', callback_data: 'menu:release' },
                            { text: 'الإنفيتات', callback_data: 'menu:invites' }
                        ],
                        [
                            { text: 'Stats', callback_data: 'menu:stats' },
                            { text: 'Tasks', callback_data: 'menu:tasks' }
                        ],
                        [
                            { text: 'Check Approvals', callback_data: 'menu:check' },
                            { text: 'Receive Source', callback_data: 'menu:receive' }
                        ],
                        [
                            { text: 'Server Status', callback_data: 'menu:status' },
                            { text: 'Backup DB', callback_data: 'menu:backup' }
                        ],
                        [
                            { text: 'Update Server', callback_data: 'menu:update' },
                            { text: 'Restart Server', callback_data: 'menu:restart' }
                        ]
                    ]
                }
            }
        );
    } else if (cmd === '/status') {
        let ver = 'unknown';
        try { ver = JSON.parse(fs.readFileSync(path.join(__dirname, 'version.json'), 'utf8')).version; } catch {}
        const upMins = Math.floor(process.uptime() / 60);
        const memMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
        await sendTelegramMessage(
            `Memora Server Status:\nVersion: v${ver}\nUptime: ${upMins} min\nMemory: ${memMb} MB\nPlatform: ${os.platform()} (${os.arch()})`,
            chatId
        );
    } else if (cmd === '/admin') {
        if (!readChatId() || readChatId() !== chatId) {
            await sendTelegramMessage('Unauthorized.', chatId);
            return;
        }
        const adminUser = store.users.find((u) => u.role === 'admin') || store.users[0];
        const email = process.env.ADMIN_EMAIL || (adminUser ? adminUser.email : 'Not set');
        await sendTelegramMessage(
            `Memora Admin Account:\nEmail: ${email}\nPassword: (hidden for security)`,
            chatId
        );
    } else if (cmd === '/backup') {
        const dbFile = path.join(__dirname, 'Secert', 'memora-db.json');
        if (!fs.existsSync(dbFile)) {
            await sendTelegramMessage('Database file not found yet.', chatId);
        } else {
            await sendTelegramFile(dbFile, 'Memora Database Backup', chatId);
        }
    } else if (cmd === '/addtask') {
        if (!arg) {
            await sendTelegramMessage('Usage: /addtask Buy milk', chatId);
        } else {
            const owner = store.users.find((u) => u.role === 'admin') || store.users[0];
            if (!owner) {
                await sendTelegramMessage('No user account in database yet.', chatId);
            } else {
                store.tasks.unshift({
                    id: Date.now(),
                    userId: owner.id,
                    title: arg,
                    note: 'Added via Telegram Bot',
                    placeName: '',
                    lat: null,
                    lng: null,
                    radius: 200,
                    done: false,
                    notified: false,
                    createdAt: new Date().toISOString()
                });
                db.writeDb(store);
                await sendTelegramMessage(`Task added: "${arg}"`, chatId);
            }
        }
    } else if (cmd === '/done') {
        const idx = parseInt(arg, 10) - 1;
        if (Number.isNaN(idx) || idx < 0 || idx >= store.tasks.length) {
            await sendTelegramMessage('Usage: /done 1 (use /tasks to see numbers)', chatId);
        } else {
            store.tasks[idx].done = !store.tasks[idx].done;
            db.writeDb(store);
            await sendTelegramMessage(`Task "${store.tasks[idx].title}" is now ${store.tasks[idx].done ? 'DONE' : 'ACTIVE'}.`, chatId);
        }
    } else if (cmd === '/blocked' || cmd === '/blocks') {
        const list = activeBlocks();
        if (!list.length) {
            await sendTelegramMessage('No IPs are blocked right now.', chatId);
        } else {
            const lines = ['Blocked IPs (saved in the database, they survive a restart):'];
            list.forEach((b, i) => {
                lines.push(`${i + 1}. ${b.ip} - ${blockTimeLeft(b)} - ${b.reason || 'no reason'}`);
            });
            lines.push('', 'Unblock one with /unblock <number>. Clear everything with /unblock all.');
            await sendTelegramMessage(lines.join('\n'), chatId);
        }
    } else if (cmd === '/block') {
        const args = arg.split(/\s+/).filter(Boolean);
        let ip = args[0] || '';
        if (ip.toLowerCase() === 'ip') ip = args[1] || '';
        if (!IP_ARG_RE.test(ip)) {
            await sendTelegramMessage(
                'Usage: /block 1.2.3.4 (permanent) or /block 1.2.3.4 30 (30 minutes), then an optional reason.\nSee the list with /blocked',
                chatId
            );
        } else {
            let rest = args.slice(ip === args[0] ? 1 : 2);
            let minutes = 0;
            let permanent = true;
            if (rest.length && /^\d+$/.test(rest[0])) {
                minutes = Math.max(1, parseInt(rest.shift(), 10));
                permanent = false;
            } else if (rest.length && /^perm(anent)?$/i.test(rest[0])) {
                rest.shift();
            }
            const reason = rest.join(' ').slice(0, 120);
            const list = activeBlocks();
            const existing = list.find((b) => b.ip === ip);
            const now = Date.now();
            const entry = {
                ip: ip,
                reason: reason || (existing && existing.reason) || 'Blocked from Telegram',
                source: 'telegram',
                blockedAt: existing && existing.blockedAt ? existing.blockedAt : now,
                expiresAt: permanent ? null : now + minutes * 60 * 1000,
                permanent: permanent
            };
            const merged = list.filter((b) => b.ip !== ip).concat([entry])
                .sort((a, b) => (Number(a.blockedAt) || 0) - (Number(b.blockedAt) || 0));
            saveBlocks(merged);
            const idx = merged.findIndex((b) => b.ip === ip) + 1;
            await sendTelegramMessage(
                `Blocked ${ip} ${permanent ? 'permanently' : 'for ' + minutes + ' min'} (#${idx} in the list).\nSaved in the database, so it survives a restart.`,
                chatId
            );
        }
    } else if (cmd === '/unblock') {
        const args = arg.split(/\s+/).filter(Boolean);
        let target = args[0] || '';
        if (target.toLowerCase() === 'ip') target = args[1] || '';
        const list = activeBlocks();
        if (!list.length) {
            await sendTelegramMessage('Nothing is blocked right now.', chatId);
        } else if (target.toLowerCase() === 'all') {
            const count = list.length;
            saveBlocks([]);
            await sendTelegramMessage(`Cleared all ${count} blocked IP(s).`, chatId);
        } else if (/^\d+$/.test(target)) {
            const idx = parseInt(target, 10) - 1;
            if (idx < 0 || idx >= list.length) {
                await sendTelegramMessage(`Usage: /unblock <number between 1 and ${list.length}>, or /unblock all. See /blocked for the numbers.`, chatId);
            } else {
                const removed = list[idx];
                saveBlocks(list.filter((b) => b.ip !== removed.ip));
                await sendTelegramMessage(`Unblocked ${removed.ip}.`, chatId);
            }
        } else if (IP_ARG_RE.test(target)) {
            saveBlocks(list.filter((b) => b.ip !== target));
            await sendTelegramMessage(`Unblocked ${target}.`, chatId);
        } else {
            await sendTelegramMessage('Usage: /unblock <number>, /unblock all, or /blocked to see the numbers.', chatId);
        }
    } else if (cmd === '/unbind') {
        const args = arg.split(/\s+/).filter(Boolean);
        const target = args[0] || '';
        const store2 = db.readDb();
        const bound = [];
        (store2.users || []).forEach((u) => {
            (Array.isArray(u.boundIps) ? u.boundIps : []).forEach((b) => {
                if (b && b.ip) bound.push({ userId: u.id, name: u.username || u.email || String(u.id), ip: b.ip });
            });
        });
        if (!bound.length) {
            await sendTelegramMessage('No address is bound to an account right now.', chatId);
        } else if (target.toLowerCase() === 'all') {
            store2.users.forEach((u) => { u.boundIps = []; });
            db.writeDb(store2);
            await sendTelegramMessage(`Cleared ${bound.length} address binding(s).`, chatId);
        } else if (/^\d+$/.test(target)) {
            const idx = parseInt(target, 10) - 1;
            if (idx < 0 || idx >= bound.length) {
                await sendTelegramMessage(`Usage: /unbind <number between 1 and ${bound.length}> or /unbind all`, chatId);
            } else {
                const pick = bound[idx];
                store2.users.forEach((u) => {
                    if (Array.isArray(u.boundIps)) u.boundIps = u.boundIps.filter((b) => !b || b.ip !== pick.ip);
                });
                db.writeDb(store2);
                await sendTelegramMessage(`Unbound ${pick.ip} from ${pick.name}.`, chatId);
            }
        } else if (IP_ARG_RE.test(target)) {
            store2.users.forEach((u) => {
                if (Array.isArray(u.boundIps)) u.boundIps = u.boundIps.filter((b) => !b || b.ip !== target);
            });
            db.writeDb(store2);
            await sendTelegramMessage(`Unbound ${target}.`, chatId);
        } else {
            const lines = ['Addresses bound to accounts:'];
            bound.forEach((b, i) => lines.push(`${i + 1}. ${b.ip} - ${b.name}`));
            lines.push('', 'Unbind one with /unbind <number>, or everything with /unbind all.');
            await sendTelegramMessage(lines.join('\n'), chatId);
        }
    } else if (cmd === '/sessions') {
        const list = liveSessions(store);
        if (!list.length) {
            await sendTelegramMessage('مفيش جلسات شغالة دلوقتي. أي جهاز بيدخل التطبيق هيتسجل هنا.', chatId);
        } else {
            const lines = [`جلسات شغالة: ${list.length}`, ''];
            list.forEach((s, i) => {
                const who = [s.deviceName || 'تطبيق', s.ip || 'من غير IP', sessionAge(s.ageMs), s.tag].join(' · ');
                lines.push(`${i + 1}. ${who}`);
                if (s.ua) lines.push(`   ${s.ua}`);
            });
            lines.push('', 'اقتل واحدة بـ /killsession <رقم> أو من الزراير تحت.');
            const rows = list.slice(0, 8).map((s, i) => ([{ text: `اقتل ${i + 1} · ${s.tag}`, callback_data: `session:kill:${s.tag}` }]));
            await sendTelegramMessage(lines.join('\n').slice(0, 3500), chatId, { reply_markup: { inline_keyboard: rows } });
        }
    } else if (cmd === '/killsession') {
        const list = liveSessions(store);
        const target = (arg.split(/\s+/).filter(Boolean)[0] || '').trim().toLowerCase();
        if (!target) {
            await sendTelegramMessage('Usage: /killsession <number from /sessions> or /killsession <tag>', chatId);
        } else if (/^\d+$/.test(target)) {
            const idx = parseInt(target, 10) - 1;
            if (idx < 0 || idx >= list.length) {
                await sendTelegramMessage(`Usage: /killsession <number between 1 and ${list.length}>. See /sessions for the numbers.`, chatId);
            } else {
                const killed = killSession(list[idx].tag);
                await sendTelegramMessage(
                    killed.ok
                        ? `قفلت الجلسة ${list[idx].tag} (${list[idx].ip || 'من غير IP'}). باقي ${Math.max(0, list.length - 1)} جلسة.`
                        : 'الجلسة دي مش موجودة خلاص.',
                    chatId
                );
            }
        } else {
            const killed = killSession(target);
            await sendTelegramMessage(
                killed.ok
                    ? `قفلت الجلسة ${target}. باقي ${Math.max(0, list.length - 1)} جلسة.`
                    : 'مفيش جلسة بالـ tag ده. بص على /sessions.',
                chatId
            );
        }
    } else if (cmd === '/check') {
        const pendingList = [];
        for (const [reqId, info] of deviceApprovals.entries()) {
            if (info.status === 'pending') pendingList.push({ reqId, ...info });
        }
        if (pendingList.length === 0) {
            await sendTelegramMessage('No pending device approval requests right now.', chatId);
        } else {
            for (const item of pendingList) {
                await sendDeviceApprovalRequest(item.reqId, item.deviceName, item.userName, chatId, { folder: item.folder, ip: item.ip });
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
    } else if (cmd === "/apk" || cmd === "/updateapk") {
        if (!ownChat) return await sendTelegramMessage("الأمر ده للمالك بس.", chatId);
        await uploadUpdateFromGithub(chatId);
    } else if (cmd === "/publish") {
        const own = typeof isOwnerChat === "function" ? isOwnerChat(chatId) : String(readChatId()) === String(chatId);
        if (!own) return await sendTelegramMessage("الأمر ده للمالك بس.", chatId);
        const pf = require("fs"), pc = require("child_process"), sc = process.env.HOME + "/memora-publish.js";
        if (!pf.existsSync(sc)) return await sendTelegramMessage("مفيش ملف النشر لسه.", chatId);
        let out = "";
        try {
            out = pc.execFileSync(process.execPath, [sc].concat(arg.trim() === "go" ? ["--go"] : []), { timeout: 120000 }).toString();
        } catch (e) {
            out = String((e.stdout || "") + (e.stderr || "")) || String(e.message || "");
        }
        await sendTelegramMessage((out.trim() || "تم.").slice(0, 3800), chatId);
        } else if (cmd === "/link") {
        const bits = arg.trim().split(/\s+/).filter(Boolean);
        if (bits.length !== 2) return await sendTelegramMessage("الطريقة: /link الإيميل ايدي الشات", chatId);
        const em = bits[0].toLowerCase(), cid = bits[1];
        const u = (store.users || []).find((x) => x && String(x.email || "").toLowerCase() === em);
        if (!u) return await sendTelegramMessage("مفيش حساب بالإيميل ده.", chatId);
        u.tgChatId = cid;
        db.writeDb(store);
        await sendTelegramMessage("تمام، تذكيرات " + em + " هتوصله على الشات " + cid + ".", chatId);
        } else if (cmd === "/backups") {
        const o3 = typeof isOwnerChat === "function" ? isOwnerChat(chatId) : String(readChatId()) === String(chatId);
        if (!o3) return await sendTelegramMessage("الأمر ده للمالك بس.", chatId);
        const fs3 = require("fs"), p3 = require("path"), d3 = p3.join(__dirname, "Backups");
        const l3 = fs3.existsSync(d3) ? fs3.readdirSync(d3).filter((f) => f.indexOf("memora-db-") === 0).sort().reverse() : [];
        await sendTelegramMessage(l3.length ? "النسخ الاحتياطية:\n" + l3.join("\n") + "\n\nللرجوع: /restore " + l3[0] : "مفيش نسخ لسه.", chatId);
    } else if (cmd === "/restore") {
        const o3 = typeof isOwnerChat === "function" ? isOwnerChat(chatId) : String(readChatId()) === String(chatId);
        if (!o3) return await sendTelegramMessage("الأمر ده للمالك بس.", chatId);
        const fs4 = require("fs"), p4 = require("path"), d4 = p4.join(__dirname, "Backups");
        const n4 = arg.trim().replace(/[^0-9a-zA-Z._-]/g, ""), f4 = p4.join(d4, n4);
        if (!n4 || !fs4.existsSync(f4)) return await sendTelegramMessage("مفيش نسخة بالاسم ده. اكتب /backups.", chatId);
        fs4.copyFileSync(f4, p4.join(__dirname, "Secert", "memora-db.json"));
        await sendTelegramMessage("رجعت للنسخة " + n4 + ".", chatId);
    } else if (cmd === "/log") {
        const o3 = typeof isOwnerChat === "function" ? isOwnerChat(chatId) : String(readChatId()) === String(chatId);
        if (!o3) return await sendTelegramMessage("الأمر ده للمالك بس.", chatId);
        const fs5 = require("fs"), p5 = require("path");
        let a5 = [];
        try { a5 = JSON.parse(fs5.readFileSync(p5.join(__dirname, "Secert", "memora-events.json"), "utf8")); } catch (e) { a5 = []; }
        if (!Array.isArray(a5) || !a5.length) return await sendTelegramMessage("مفيش سجل لسه.", chatId);
        const t5 = a5.slice(-15).reverse().map((e) => String(e.ts || "").slice(5, 16).replace("T", " ") + "  " + e.kind + "  " + (e.detail || ""));
        await sendTelegramMessage(t5.join("\n").slice(0, 3800), chatId);
        } else if (cmd === "/addall") {
    if (typeof isOwnerChat === "function" ? !isOwnerChat(chatId) : String(readChatId()) !== String(chatId)) return await sendTelegramMessage("الأمر ده للمالك بس.", chatId);
    const U = "الطريقة: /addall المهمة @ 21:30";
    let t = arg, w2 = "", due = null, dt = "";
    const ai = arg.lastIndexOf("@");
    if (ai > -1) { t = arg.slice(0, ai).trim(); w2 = arg.slice(ai + 1).trim(); }
    if (!t) return await sendTelegramMessage(U, chatId);
    if (w2) {
        const m = w2.match(/^(\d{1,2})[:.](\d{2})$/), hh = m ? +m[1] : -1, mm = m ? +m[2] : -1;
        if (!m || hh > 23 || mm > 59) return await sendTelegramMessage(U, chatId);
        const w = new Date(), d = new Date(w.getFullYear(), w.getMonth(), w.getDate(), hh, mm, 0, 0);
        if (d <= w) d.setDate(d.getDate() + 1);
        due = d.toISOString();
        dt = "، والتذكير " + String(hh).padStart(2, "0") + ":" + String(mm).padStart(2, "0") + " يوم " + d.getDate() + "/" + (d.getMonth() + 1);
    }
    const us = (store.users || []).filter((u) => u && u.id);
    if (!us.length) return await sendTelegramMessage("مفيش حسابات لسه.", chatId);
    if (!store.tasks) store.tasks = [];
    const to = us.filter((u) => !store.tasks.some((x) => x && x.userId === u.id && String(x.title || "").trim() === t && !x.done));
    if (!to.length) return await sendTelegramMessage("كلهم عندهم المهمة دي مفتوحة.", chatId);
    global.__memoraAll = { chatId: chatId, title: t, dueAt: due, dueTxt: dt, ids: to.map((u) => u.id), at: Date.now() };
    await sendTelegramMessage("هتتبعت لـ " + to.length + " من " + us.length + " حساب" + dt + ". اكتب /yes خلال 10 دقايق.", chatId);
    } else if (cmd === "/yes") {
    const p = global.__memoraAll;
    global.__memoraAll = null;
    if (!p || p.chatId !== chatId || Date.now() - p.at > 6e5) return await sendTelegramMessage("مفيش حاجة مستنية تأكيد.", chatId);
    if (!Array.isArray(store.tasks)) store.tasks = [];
    let n = 0;
    for (const id of p.ids) {
        store.tasks.unshift({ id: Date.now() + n, userId: id, title: p.title, note: "", placeName: "", lat: null, lng: null, radius: 200, dueAt: p.dueAt, reminded: false, done: false, notified: false, createdAt: new Date().toISOString(), fromAdmin: true });
        n++;
    }
    if (n) db.writeDb(store);
    await sendTelegramMessage("اتبعتت لـ " + n + " حساب" + p.dueTxt, chatId);
        } else if (cmd === '/stats') {
        const doneCount = store.tasks.filter((t) => t.done).length;
        await sendTelegramMessage(
            `Memora Stats:\nUsers: ${store.users.length}\nTasks: ${store.tasks.length} (${doneCount} done)`,
            chatId
        );
    } else if (cmd === '/logo') {
        if (!ownChat) return await sendTelegramMessage('الأمر ده للمالك بس.', chatId);
        if (/reset|default|الأصلي|الاصلي|امسح/.test(arg)) {
            try { fs.unlinkSync(BRANDING_FILE); } catch {}
            return await sendTelegramMessage('رجّعت اللوجو الأصلي.', chatId);
        }
        const has = fs.existsSync(BRANDING_FILE);
        const caption = has
            ? 'ده اللوجو الحالي. ابعت أي صورة وأنا أبدّلها على طول.'
            : 'ده اللوجو الأصلي. ابعت صورة وأنا أبدّلها على طول.';
        if (has) {
            try {
                await tgRequest('sendPhoto', { chat_id: chatId, photo: BRANDING_FILE, caption });
                return;
            } catch {}
        }
        return await sendTelegramMessage(caption, chatId, has ? {
            reply_markup: { inline_keyboard: [[{ text: 'رجّع الأصلي', callback_data: 'brand:reset' }]] }
        } : undefined);
    } else if (cmd === '/invite') {
        // The code opens an account, so the account is made here first: name, password,
        // then whether it is an admin. Nothing is created until the last answer.
        if (!ownChat) return await sendTelegramMessage('الأمر ده للمالك بس.', chatId);
        pendingInvite = { chatId: String(chatId), step: 'name', username: '', passwordHash: '', role: 'user', startedAt: Date.now() };
        return await sendTelegramMessage(
            'هنعمل حساب جديد بكود إنفيت.\n\n١) اسم الحساب إيه؟ (حروف أو أرقام أو _ . - من غير مسافات)\n\nفي أي وقت: /cancel يلغي.',
            chatId
        );
    } else if (cmd === '/invites') {
        try {
            const invites = require('./invites');
            const list = invites.readInvites();
            const live = list.filter((i) => invites.inviteStatus(i) === 'live');
            const used = list.filter((i) => invites.inviteStatus(i) === 'used');
            const dead = list.filter((i) => ['revoked', 'expired'].indexOf(invites.inviteStatus(i)) > -1);
            const lines = [`إنفيتات شغالة: ${live.length}`];
            live.slice(-10).forEach((i) => {
                const left = i.expiresAt ? Math.max(0, Math.round((Date.parse(i.expiresAt) - Date.now()) / 3600000)) : 0;
                lines.push(`• ${i.code} → ${i.username || i.email || 'حساب مش معروف'}${i.role === 'admin' ? ' (أدمن)' : ''} • فاضل ${left} ساعة`);
            });
            if (used.length) {
                lines.push('', `اتستخدموا: ${used.length}`);
                used.slice(-8).forEach((i) => {
                    lines.push(`• ${i.code} → ${i.usedBy || '؟'} • ${localWhen(i.usedAt)}${i.usedFrom ? ' • ' + i.usedFrom : ''}`);
                });
            }
            if (dead.length) lines.push('', `اتلغوا أو خلص وقتهم: ${dead.length}`);
            if (!list.length) lines.push('مفيش ولا إنفيت لسه. اكتب /invite.');
            const kb = live.slice(-5).map((i) => [{ text: `إلغاء ${i.code}`, callback_data: `invite:revoke:${i.code}` }]);
            return await sendTelegramMessage(lines.join('\n').slice(0, 3800), chatId, kb.length ? { reply_markup: { inline_keyboard: kb } } : undefined);
        } catch (err) {
            return await sendTelegramMessage(`مش قادر أقرا الإنفيتات: ${err.message}`, chatId);
        }
    } else if (cmd === '/settings' || cmd === '/panel') {
        if (!ownChat) return await sendTelegramMessage('الأمر ده للمالك بس.', chatId);
        const env = readEnvFile();
        const signup = String(process.env.ALLOW_SIGNUP || env.ALLOW_SIGNUP || 'false') === 'true';
        const otp = String(process.env.REQUIRE_OTP || env.REQUIRE_OTP || 'false') === 'true';
        const branding = fs.existsSync(BRANDING_FILE) ? 'لوجو مخصص' : 'اللوجو الأصلي';
        return await sendTelegramMessage(
            `لوحة التحكم\nالحسابات الجديدة: ${signup ? 'مسموحة' : 'مقفولة'}\nكود التحقق على تيليجرام: ${otp ? 'مطلوب' : 'مقفول'}\nاللوجو: ${branding}\nالسيرفر: v${currentPublishedVersion()}`,
            chatId,
            {
                reply_markup: {
                    inline_keyboard: [
                        [{ text: signup ? 'اقفل الحسابات الجديدة' : 'اسمح بحسابات جديدة', callback_data: signup ? 'set:signup:off' : 'set:signup:on' }],
                        [{ text: otp ? 'اقفل كود التحقق' : 'اطلب كود تحقق', callback_data: otp ? 'set:otp:off' : 'set:otp:on' }],
                        [{ text: 'إنفيت جديد', callback_data: 'menu:invite' }, { text: 'الإنفيتات', callback_data: 'menu:invites' }],
                        [{ text: 'اللوجو', callback_data: 'menu:logo' }, { text: 'المستخدمين', callback_data: 'menu:people' }],
                        [{ text: 'حدّث السيرفر', callback_data: 'menu:update' }, { text: 'اعمل إصدار', callback_data: 'menu:release' }]
                    ]
                }
            }
        );
    } else if (cmd === '/people' || cmd === '/users') {
        if (!ownChat) return await sendTelegramMessage('الأمر ده للمالك بس.', chatId);
        const users = store.users || [];
        if (!users.length) return await sendTelegramMessage('مفيش حسابات لسه.', chatId);
        const lines = users.slice(0, 25).map((u, i) => `${i + 1}. ${u.username || u.email}${u.role === 'owner' || u.role === 'admin' ? ' (مالك)' : ''}${u.tgChatId ? ' • تيليجرام' : ''}`);
        return await sendTelegramMessage(`الحسابات (${users.length}):\n${lines.join('\n')}\n\nعشان تمسح حساب: /deluser <الإيميل>`, chatId);
    } else if (cmd === '/deluser') {
        if (!ownChat) return await sendTelegramMessage('الأمر ده للمالك بس.', chatId);
        const wanted = arg.trim().toLowerCase();
        const user = (store.users || []).find((u) => String(u.email || '').toLowerCase() === wanted || String(u.username || '').toLowerCase() === wanted);
        if (!user) return await sendTelegramMessage('مفيش حساب بالاسم ده.', chatId);
        return await sendTelegramMessage(`متأكد تمسح حساب ${user.username || user.email}؟ المهام بتاعته هتفضل على السيرفر.`, chatId, {
            reply_markup: { inline_keyboard: [[
                { text: 'امسح', callback_data: `deluser:yes:${user.id}` },
                { text: 'لا', callback_data: 'deluser:no:' }
            ]] }
        });
    } else if (cmd === '/release') {
        if (!ownChat) return await sendTelegramMessage('الأمر ده للمالك بس.', chatId);
        const token = process.env.GITHUB_TOKEN || readEnvFile().GITHUB_TOKEN || '';
        const version = currentPublishedVersion();
        if (!token) {
            return await sendTelegramMessage(
                'عشان أعمل إصدار على جيتهاب من هنا، محتاج توكن. حطّه مرة واحدة في ~/memora/Secert/.env بالسطر ده:\nGITHUB_TOKEN=...\nوبعدها /release هيشتغل.',
                chatId
            );
        }
        return await sendTelegramMessage(`أعمل إصدار v${version} على جيتهاب دلوقتي؟`, chatId, {
            reply_markup: { inline_keyboard: [[
                { text: 'اعمل الإصدار', callback_data: `release:yes:${version}` },
                { text: 'لا', callback_data: 'release:no:' }
            ]] }
        });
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

function syncBotCommandsMenu() {
    if (!getBotToken()) return;
    tgRequest('setMyCommands', {
        commands: [
            { command: "addall", description: "مهمة لكل الحسابات (مثال: /addall شراء لبن @ 21:30)" },
            { command: 'start', description: 'فتح لوحة التحكم والأزرار التفاعلية' },
            { command: 'menu', description: 'عرض قائمة التحكم السريعة' },
            { command: 'stats', description: 'عرض عدد المستخدمين والمهام' },
            { command: 'tasks', description: 'عرض آخر المهام' },
            { command: 'addtask', description: 'إضافة مهمة جديدة (مثال: /addtask شراء طلبات)' },
            { command: 'done', description: 'إنهاء أو تفعيل مهمة (مثال: /done 1)' },
            { command: 'receive', description: 'اختيار مصدر سحب الملفات (GitHub أو الموبايل)' },
            { command: 'check', description: 'فحص طلبات الموافقة على الأجهزة' },
            { command: 'status', description: 'فحص حالة السيرفر والأداء' },
            { command: 'admin', description: 'عرض إيميل وباسورد الأدمن' },
            { command: 'backup', description: 'تحميل نسخة احتياطية لقاعدة البيانات' },
            { command: 'update', description: 'تحديث السيرفر وإعادة التشغيل' },
            { command: 'blocked', description: 'عرض قائمة عناوين IP المحظورة' },
            { command: 'block', description: 'حظر عنوان IP (مثال: /block 1.2.3.4 30)' },
            { command: 'unblock', description: 'فك الحظر برقم أو الكل (مثال: /unblock 1)' },
            { command: 'sessions', description: 'الجلسات الشغالة: IP والجهاز ومدة الدخول' },
            { command: 'killsession', description: 'اقفل جلسة واحدة (مثال: /killsession 1)' },
            { command: 'apk', description: 'ارفع أحدث نسخة من جيتهاب للسيرفر' },
            { command: 'restart', description: 'إعادة تشغيل السيرفر' },
            { command: 'invite', description: 'حساب جديد بكود إنفيت (اسم، باسورد، أدمن؟)' },
            { command: 'invites', description: 'الإنفيتات: الشغال، مين استخدمه وامتى' },
            { command: 'settings', description: 'لوحة التحكم: حسابات، لوجو، إصدار' },
            { command: 'logo', description: 'عرض أو تغيير اللوجو (ابعت صورة)' },
            { command: 'people', description: 'قائمة الحسابات' },
            { command: 'deluser', description: 'مسح حساب (بعد تأكيد)' },
            { command: 'release', description: 'عمل إصدار على جيتهاب (بعد تأكيد)' }
        ]
    }).catch(() => {});
}

function initTelegramBot() {
    if (!getBotToken()) {
        // The token is a secret and it is never in the repo: it comes from Secert/.env or
        // from the environment. Saying so out loud beats a bot that silently does nothing.
        console.error(
            '[Telegram] TELEGRAM_BOT_TOKEN is not set, so the bot is off.\n' +
            '           Put TELEGRAM_BOT_TOKEN=... in Secert/.env (or export it) and start the server again.\n' +
            '           The server itself keeps working without it.'
        );
        return;
    }
    if (botInitialized) return;
    botInitialized = true;
    if (process.env.DISABLE_TELEGRAM_POLLING === 'true') {
        console.log('[Telegram] Polling disabled (send-only mode).');
        return;
    }
    console.log('[Telegram] Bot polling started.');
    syncBotCommandsMenu();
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
    __update: { fetchGithubApk, fetchGithubRelease, uploadUpdateFromGithub, publishApk, currentPublishedVersion, normalizeVersion },
    githubUpdate: { fetchGithubApk, fetchGithubRelease, publishApk, currentPublishedVersion, normalizeVersion },
    runTextCommand,
    initTelegramBot,
    setPairCodeProvider,
    sendTelegramMessage,
    getLastSend,
    sendDeviceApprovalRequest,
    getDeviceApprovalStatus,
    getReceiveSource,
    saveChatId,
    readChatId
};
