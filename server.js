const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const db = require('./db');
const {
    initWhatsApp,
    sendWhatsAppCode,
    getWhatsAppStatus,
    normalizePhone
} = require('./whatsapp');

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
    '/app.js': { file: 'app.js', type: 'application/javascript; charset=utf-8' },
    '/favicon.png': { file: 'favicon.png', type: 'image/png' }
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

function getAuthUser(req) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return null;

    const data = db.readDb();
    const session = data.sessions.find((s) => s.token === token);
    if (!session) return null;

    return data.users.find((u) => u.id === session.userId) || null;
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

    if (req.method === 'GET' && pathname === '/api/whatsapp/status') {
        return sendJson(res, 200, getWhatsAppStatus());
    }

    // Step 1: Request WhatsApp OTP
    if (req.method === 'POST' && pathname === '/api/auth/request-otp') {
        try {
            const body = await readBody(req);
            const phone = normalizePhone(body.phone);
            const name = String(body.name || '').trim();

            if (phone.length < 10) {
                return sendJson(res, 400, { error: 'Please enter a valid phone number' });
            }

            const data = db.readDb();
            const existingUser = data.users.find((u) => u.phone === phone);
            if (!existingUser && !name) {
                return sendJson(res, 400, { error: 'Please enter your name for new accounts' });
            }

            const code = String(crypto.randomInt(100000, 999999));
            const expiresAt = Date.now() + 5 * 60 * 1000;

            await sendWhatsAppCode(phone, code);

            data.otps = data.otps.filter((o) => o.phone !== phone);
            data.otps.push({ phone, name: name || (existingUser ? existingUser.name : 'User'), code, expiresAt });
            db.writeDb(data);

            return sendJson(res, 200, {
                ok: true,
                message: 'Verification code sent to your WhatsApp'
            });
        } catch (err) {
            return sendJson(res, 500, { error: err.message });
        }
    }

    // Step 2: Verify WhatsApp OTP & Sign In
    if (req.method === 'POST' && pathname === '/api/auth/verify-otp') {
        try {
            const body = await readBody(req);
            const phone = normalizePhone(body.phone);
            const code = String(body.code || '').trim();

            const data = db.readDb();
            const otpEntry = data.otps.find((o) => o.phone === phone);

            if (!otpEntry || otpEntry.expiresAt < Date.now()) {
                return sendJson(res, 400, { error: 'Verification code expired or not found' });
            }

            if (otpEntry.code !== code) {
                return sendJson(res, 401, { error: 'Incorrect verification code' });
            }

            let user = data.users.find((u) => u.phone === phone);
            if (!user) {
                user = {
                    id: Date.now(),
                    name: otpEntry.name,
                    phone,
                    createdAt: new Date().toISOString()
                };
                data.users.push(user);
            }

            data.otps = data.otps.filter((o) => o.phone !== phone);

            const token = crypto.randomBytes(24).toString('hex');
            data.sessions.push({ token, userId: user.id, createdAt: new Date().toISOString() });
            db.writeDb(data);

            return sendJson(res, 200, { token, user });
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    if (req.method === 'GET' && pathname === '/api/auth/me') {
        const user = getAuthUser(req);
        if (!user) return sendJson(res, 401, { error: 'Unauthorized' });
        return sendJson(res, 200, { user });
    }

    if (req.method === 'POST' && pathname === '/api/auth/signout') {
        const header = req.headers.authorization || '';
        const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
        if (token) {
            const data = db.readDb();
            data.sessions = data.sessions.filter((s) => s.token !== token);
            db.writeDb(data);
        }
        return sendJson(res, 200, { ok: true });
    }

    // Tasks API
    if (pathname.startsWith('/api/tasks')) {
        const user = getAuthUser(req);
        if (!user) return sendJson(res, 401, { error: 'Please sign in first' });

        if (req.method === 'GET' && pathname === '/api/tasks') {
            const data = db.readDb();
            const userTasks = data.tasks.filter((t) => t.userId === user.id);
            return sendJson(res, 200, { tasks: userTasks });
        }

        if (req.method === 'POST' && pathname === '/api/tasks') {
            try {
                const body = await readBody(req);
                const title = String(body.title || '').trim();
                if (!title) return sendJson(res, 400, { error: 'Task title is required' });

                const data = db.readDb();
                const newTask = {
                    id: Date.now(),
                    userId: user.id,
                    title,
                    note: String(body.note || '').trim(),
                    placeName: String(body.placeName || '').trim(),
                    lat: typeof body.lat === 'number' && Number.isFinite(body.lat) ? body.lat : null,
                    lng: typeof body.lng === 'number' && Number.isFinite(body.lng) ? body.lng : null,
                    radius: parseInt(body.radius, 10) || 200,
                    done: false,
                    notified: false,
                    createdAt: new Date().toISOString()
                };

                data.tasks.unshift(newTask);
                db.writeDb(data);
                return sendJson(res, 201, { task: newTask });
            } catch (err) {
                return sendJson(res, 400, { error: err.message });
            }
        }

        const taskMatch = pathname.match(/^\/api\/tasks\/(\d+)$/);
        if (taskMatch) {
            const taskId = Number(taskMatch[1]);
            const data = db.readDb();
            const task = data.tasks.find((t) => t.id === taskId && t.userId === user.id);
            if (!task) return sendJson(res, 404, { error: 'Task not found' });

            if (req.method === 'PATCH') {
                try {
                    const body = await readBody(req);
                    if (typeof body.done === 'boolean') task.done = body.done;
                    if (typeof body.notified === 'boolean') task.notified = body.notified;
                    db.writeDb(data);
                    return sendJson(res, 200, { task });
                } catch (err) {
                    return sendJson(res, 400, { error: err.message });
                }
            }

            if (req.method === 'DELETE') {
                data.tasks = data.tasks.filter((t) => !(t.id === taskId && t.userId === user.id));
                db.writeDb(data);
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
    getLocalIPs().forEach((ip) => {
        console.log(`Network access: http://${ip}:${PORT}`);
    });
    initWhatsApp();
});
