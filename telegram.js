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
    return cachedChatId;
}

async function ensureAuthorizedChat(chatId) {
    const id = String(chatId || '').trim();
    if (!cachedChatId) {
        await sendTelegramMessage(
            `TELEGRAM_CHAT_ID is not set.\nYour Chat ID is: ${id}\nAdd TELEGRAM_CHAT_ID=${id} to Secert/.env to authorize this chat.`,
            id
        );
        return false;
    }
    if (cachedChatId !== id) {
        await sendTelegramMessage('Unauthorized.', id);
        return false;
    }
    return true;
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
                const [action, value] = payload.split(':');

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

            // Save any document sent directly to the bot into Receive/
            if (msg.document && msg.document.file_id) {
                try {
                    const fileInfo = await tgRequest('getFile', { file_id: msg.document.file_id });
                    if (fileInfo && fileInfo.ok && fileInfo.result && fileInfo.result.file_path) {
                        const fileUrl = `https://api.telegram.org/file/bot${getBotToken()}/${fileInfo.result.file_path}`;
                        const dl = await fetch(fileUrl, { signal: AbortSignal.timeout(15000) });
                        if (dl.ok) {
                            const safeName = path.basename(msg.document.file_name || `file_${Date.now()}`);
                            const rxDir = path.join(__dirname, 'Receive');
                            fs.mkdirSync(rxDir, { recursive: true });
                            fs.writeFileSync(path.join(rxDir, safeName), Buffer.from(await dl.arrayBuffer()));
                            await sendTelegramMessage(`Saved "${safeName}" into Receive/!`, chatId);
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

async function runTextCommand(rawText, chatId) {
    const parts = rawText.trim().split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const arg = rawText.slice(parts[0].length).trim();
    const store = db.readDb();
    const ownChat = typeof isOwnerChat === "function" ? isOwnerChat(chatId) : String(cachedChatId) === String(chatId);
    const OWNER_ONLY = ["/admin", "/backup", "/update", "/restart", "/receive", "/recive", "/check", "/adminre", "/link", "/people", "/remove", "/addall", "/publish"];
    if (!ownChat && OWNER_ONLY.indexOf(cmd) > -1) return await sendTelegramMessage("الأمر ده للمالك بس.", chatId);

    if (cmd === '/start' || cmd === '/menu') {
        await sendTelegramMessage(
            `Memora Bot Control Menu (Chat ID: ${chatId})\nSite: https://seif796.github.io/memora/\n\nText Commands:\n/addtask <title> - Add a task\n/done <number> - Mark task done\n/backup - Download DB backup\n/status - Server health & uptime`,
            chatId,
            {
                reply_markup: {
                    inline_keyboard: [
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
        if (!cachedChatId || cachedChatId !== chatId) {
            await sendTelegramMessage('Unauthorized.', chatId);
            return;
        }
        const adminUser = store.users.find((u) => u.role === 'admin') || store.users[0];
        const email = process.env.ADMIN_EMAIL || (adminUser ? adminUser.email : 'Not set');
        await sendTelegramMessage(
            `Memora Admin Account:\nEmail: ${email}\nPassword: (hidden for security)\nSite: https://seif796.github.io/memora/`,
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
    } else if (cmd === "/publish") {
        const own = typeof isOwnerChat === "function" ? isOwnerChat(chatId) : String(cachedChatId) === String(chatId);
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
        const o3 = typeof isOwnerChat === "function" ? isOwnerChat(chatId) : String(cachedChatId) === String(chatId);
        if (!o3) return await sendTelegramMessage("الأمر ده للمالك بس.", chatId);
        const fs3 = require("fs"), p3 = require("path"), d3 = p3.join(__dirname, "Backups");
        const l3 = fs3.existsSync(d3) ? fs3.readdirSync(d3).filter((f) => f.indexOf("memora-db-") === 0).sort().reverse() : [];
        await sendTelegramMessage(l3.length ? "النسخ الاحتياطية:\n" + l3.join("\n") + "\n\nللرجوع: /restore " + l3[0] : "مفيش نسخ لسه.", chatId);
    } else if (cmd === "/restore") {
        const o3 = typeof isOwnerChat === "function" ? isOwnerChat(chatId) : String(cachedChatId) === String(chatId);
        if (!o3) return await sendTelegramMessage("الأمر ده للمالك بس.", chatId);
        const fs4 = require("fs"), p4 = require("path"), d4 = p4.join(__dirname, "Backups");
        const n4 = arg.trim().replace(/[^0-9a-zA-Z._-]/g, ""), f4 = p4.join(d4, n4);
        if (!n4 || !fs4.existsSync(f4)) return await sendTelegramMessage("مفيش نسخة بالاسم ده. اكتب /backups.", chatId);
        fs4.copyFileSync(f4, p4.join(__dirname, "Secert", "memora-db.json"));
        await sendTelegramMessage("رجعت للنسخة " + n4 + ".", chatId);
    } else if (cmd === "/log") {
        const o3 = typeof isOwnerChat === "function" ? isOwnerChat(chatId) : String(cachedChatId) === String(chatId);
        if (!o3) return await sendTelegramMessage("الأمر ده للمالك بس.", chatId);
        const fs5 = require("fs"), p5 = require("path");
        let a5 = [];
        try { a5 = JSON.parse(fs5.readFileSync(p5.join(__dirname, "Secert", "memora-events.json"), "utf8")); } catch (e) { a5 = []; }
        if (!Array.isArray(a5) || !a5.length) return await sendTelegramMessage("مفيش سجل لسه.", chatId);
        const t5 = a5.slice(-15).reverse().map((e) => String(e.ts || "").slice(5, 16).replace("T", " ") + "  " + e.kind + "  " + (e.detail || ""));
        await sendTelegramMessage(t5.join("\n").slice(0, 3800), chatId);
        } else if (cmd === "/addall") {
    if (typeof isOwnerChat === "function" ? !isOwnerChat(chatId) : String(cachedChatId) !== String(chatId)) return await sendTelegramMessage("الأمر ده للمالك بس.", chatId);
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
            { command: 'restart', description: 'إعادة تشغيل السيرفر' }
        ]
    }).catch(() => {});
}

function initTelegramBot() {
    if (!getBotToken() || botInitialized) return;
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
    initTelegramBot,
    sendTelegramMessage,
    sendDeviceApprovalRequest,
    getDeviceApprovalStatus,
    getReceiveSource
};
