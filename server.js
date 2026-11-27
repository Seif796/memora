const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const db = require('./db');

// Load .env if present
function loadEnv() {
    const envPath = path.join(__dirname, '.env');
    if (!fs.existsSync(envPath)) return;

    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIndex = trimmed.indexOf('=');
        if (eqIndex === -1) continue;
        const key = trimmed.slice(0, eqIndex).trim();
        const value = trimmed.slice(eqIndex + 1).trim();
        if (!process.env[key]) {
            process.env[key] = value;
        }
    }
}

loadEnv();

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_FILES = {
    '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
    '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8' },
    '/index.css': { file: 'index.css', type: 'text/css; charset=utf-8' },
    '/app.js': { file: 'app.js', type: 'application/javascript; charset=utf-8' }
};

function sendJson(res, statusCode, data) {
    res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
}

function readBody(req) {
    return new Promise((resolve, reject) => {
        let raw = '';
        req.on('data', (chunk) => {
            raw += chunk;
            if (raw.length > 1e6) {
                reject(new Error('Body too large'));
                req.destroy();
            }
        });
        req.on('end', () => {
            if (!raw) return resolve({});
            try {
                resolve(JSON.parse(raw));
            } catch {
                reject(new Error('Invalid JSON'));
            }
        });
        req.on('error', reject);
    });
}

function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
    const [salt, key] = storedHash.split(':');
    if (!salt || !key) return false;
    const derived = crypto.scryptSync(password, salt, 64);
    const keyBuf = Buffer.from(key, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
}

function getAuthUser(req) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return null;

    const row = db.prepare(`
        SELECT users.id, users.name, users.email
        FROM sessions
        JOIN users ON users.id = sessions.user_id
        WHERE sessions.token = ?
    `).get(token);

    return row || null;
}

let cachedChatId = process.env.TELEGRAM_CHAT_ID || '';

async function resolveTelegramChatId(botToken) {
    if (cachedChatId) return cachedChatId;

    try {
        const res = await fetch(`https://api.telegram.org/bot${botToken}/getUpdates`);
        const data = await res.json();
        if (data.ok && Array.isArray(data.result)) {
            for (let i = data.result.length - 1; i >= 0; i--) {
                const msg = data.result[i].message || data.result[i].my_chat_member;
                if (msg && msg.chat && msg.chat.id) {
                    cachedChatId = String(msg.chat.id);
                    return cachedChatId;
                }
            }
        }
    } catch (err) {
        console.error('Telegram getUpdates failed:', err.message);
    }

    return '';
}

async function notifyTelegramSignup(user) {
    const botToken = process.env.TELEGRAM_BOT_TOKEN || '';
    if (!botToken) return;

    const chatId = await resolveTelegramChatId(botToken);
    if (!chatId) {
        console.log('Telegram token set, send /start to your bot first so we can get your chat ID.');
        return;
    }

    const text = [
        'New Memora Account Created',
        `Name: ${user.name}`,
        `Email: ${user.email}`,
        `User ID: #${user.id}`
    ].join('\n');

    try {
        await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, text })
        });
    } catch (err) {
        console.error('Failed to send Telegram notification:', err.message);
    }
}

function formatTask(row) {
    return {
        id: row.id,
        title: row.title,
        note: row.note,
        placeName: row.place_name,
        lat: row.lat,
        lng: row.lng,
        radius: row.radius,
        done: Boolean(row.done),
        notified: Boolean(row.notified)
    };
}

const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    // Serve static frontend files
    if (req.method === 'GET' && PUBLIC_FILES[pathname]) {
        const asset = PUBLIC_FILES[pathname];
        const filePath = path.join(__dirname, asset.file);
        fs.readFile(filePath, (err, content) => {
            if (err) {
                res.writeHead(404);
                return res.end('Not found');
            }
            res.writeHead(200, { 'Content-Type': asset.type });
            res.end(content);
        });
        return;
    }

    // Auth routes
    if (req.method === 'POST' && pathname === '/api/signup') {
        try {
            const body = await readBody(req);
            const name = String(body.name || '').trim();
            const email = String(body.email || '').trim().toLowerCase();
            const password = String(body.password || '');

            if (!name || !email || password.length < 4) {
                return sendJson(res, 400, { error: 'Please enter your name, email, and a password (min 4 characters)' });
            }

            const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
            if (existing) {
                return sendJson(res, 409, { error: 'An account with this email already exists' });
            }

            const passwordHash = hashPassword(password);
            const result = db.prepare(
                'INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)'
            ).run(name, email, passwordHash);

            const user = { id: Number(result.lastInsertRowid), name, email };
            const token = crypto.randomBytes(24).toString('hex');
            db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, user.id);

            notifyTelegramSignup(user);

            return sendJson(res, 201, { token, user });
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    if (req.method === 'POST' && pathname === '/api/signin') {
        try {
            const body = await readBody(req);
            const email = String(body.email || '').trim().toLowerCase();
            const password = String(body.password || '');

            const row = db.prepare(
                'SELECT id, name, email, password_hash FROM users WHERE email = ?'
            ).get(email);

            if (!row || !verifyPassword(password, row.password_hash)) {
                return sendJson(res, 401, { error: 'Invalid email or password' });
            }

            const token = crypto.randomBytes(24).toString('hex');
            db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, row.id);

            return sendJson(res, 200, {
                token,
                user: { id: row.id, name: row.name, email: row.email }
            });
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    if (req.method === 'POST' && pathname === '/api/signout') {
        const header = req.headers.authorization || '';
        const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
        if (token) {
            db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
        }
        return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' && pathname === '/api/me') {
        const user = getAuthUser(req);
        if (!user) return sendJson(res, 401, { error: 'Unauthorized' });
        return sendJson(res, 200, { user });
    }

    // Tasks routes (protected)
    if (pathname.startsWith('/api/tasks')) {
        const user = getAuthUser(req);
        if (!user) return sendJson(res, 401, { error: 'Please sign in first' });

        if (req.method === 'GET' && pathname === '/api/tasks') {
            const rows = db.prepare(
                'SELECT * FROM tasks WHERE user_id = ? ORDER BY id DESC'
            ).all(user.id);
            return sendJson(res, 200, { tasks: rows.map(formatTask) });
        }

        if (req.method === 'POST' && pathname === '/api/tasks') {
            try {
                const body = await readBody(req);
                const title = String(body.title || '').trim();
                if (!title) return sendJson(res, 400, { error: 'Task title is required' });

                const note = String(body.note || '').trim();
                const placeName = String(body.placeName || '').trim();
                const lat = typeof body.lat === 'number' && Number.isFinite(body.lat) ? body.lat : null;
                const lng = typeof body.lng === 'number' && Number.isFinite(body.lng) ? body.lng : null;
                const radius = parseInt(body.radius, 10) || 200;

                const result = db.prepare(`
                    INSERT INTO tasks (user_id, title, note, place_name, lat, lng, radius)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                `).run(user.id, title, note, placeName, lat, lng, radius);

                const created = db.prepare('SELECT * FROM tasks WHERE id = ?').get(result.lastInsertRowid);
                return sendJson(res, 201, { task: formatTask(created) });
            } catch (err) {
                return sendJson(res, 400, { error: err.message });
            }
        }

        const taskMatch = pathname.match(/^\/api\/tasks\/(\d+)$/);
        if (taskMatch) {
            const taskId = Number(taskMatch[1]);
            const existing = db.prepare(
                'SELECT * FROM tasks WHERE id = ? AND user_id = ?'
            ).get(taskId, user.id);

            if (!existing) return sendJson(res, 404, { error: 'Task not found' });

            if (req.method === 'PATCH') {
                try {
                    const body = await readBody(req);
                    const done = typeof body.done === 'boolean' ? (body.done ? 1 : 0) : existing.done;
                    const notified = typeof body.notified === 'boolean' ? (body.notified ? 1 : 0) : existing.notified;

                    db.prepare(
                        'UPDATE tasks SET done = ?, notified = ? WHERE id = ? AND user_id = ?'
                    ).run(done, notified, taskId, user.id);

                    const updated = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
                    return sendJson(res, 200, { task: formatTask(updated) });
                } catch (err) {
                    return sendJson(res, 400, { error: err.message });
                }
            }

            if (req.method === 'DELETE') {
                db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?').run(taskId, user.id);
                return sendJson(res, 200, { ok: true });
            }
        }
    }

    sendJson(res, 404, { error: 'Not found' });
});

function getLocalIPs() {
    const nets = os.networkInterfaces();
    const ips = [];
    for (const iface of Object.values(nets)) {
        for (const details of iface || []) {
            if (details.family === 'IPv4' && !details.internal) {
                ips.push(details.address);
            }
        }
    }
    return ips;
}

server.listen(PORT, () => {
    console.log(`Memora server running at http://localhost:${PORT}`);
    const ips = getLocalIPs();
    ips.forEach((ip) => {
        console.log(`Network access: http://${ip}:${PORT}`);
    });
});
