const http = require('node:http');
const dns = require('node:dns');
dns.setDefaultResultOrder('ipv4first');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { execFile } = require('node:child_process');
const db = require(path.join(__dirname, 'db.js'));
// Phone numbers are still normalised for account records, but nothing in Memora talks to
// WhatsApp any more: the app posts its own notifications, and Telegram is the only chat bot.
function normalizePhone(rawPhone) {
    const digits = String(rawPhone || '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('01') && digits.length === 11) return `2${digits}`;
    if (digits.startsWith('00')) return digits.slice(2);
    return digits;
}
// Load Secert/.env (or root .env) if present
function loadEnv() {
    const secretEnv = path.join(__dirname, 'Secert', '.env');
    const rootEnv = path.join(__dirname, '.env');
    const envPath = fs.existsSync(secretEnv) ? secretEnv : rootEnv;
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

function updateEnv(updates) {
    const secretDir = path.join(__dirname, 'Secert');
    fs.mkdirSync(secretDir, { recursive: true });
    const envPath = path.join(secretDir, '.env');
    const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8').split(/\r?\n/) : [];
    const map = new Map();

    for (const line of existing) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const idx = trimmed.indexOf('=');
        if (idx !== -1) {
            map.set(trimmed.slice(0, idx).trim(), trimmed.slice(idx + 1).trim());
        }
    }

    for (const [k, v] of Object.entries(updates)) {
        if (v === undefined || v === null) continue;
        const strVal = String(v).trim();
        map.set(k, strVal);
        process.env[k] = strVal;
    }

    const out = Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
    fs.writeFileSync(envPath, out, 'utf8');
}

loadEnv();

// Only now require the Telegram side: it reads TELEGRAM_CHAT_ID the moment it loads, so
// reading .env afterwards left a clean install with no chat id and every send a silent
// no-op (his phone only worked because Secert/chat-id.txt was already there).
const {
    initTelegramBot,
    setPairCodeProvider,
    sendTelegramMessage,
    getLastSend,
    sendDeviceApprovalRequest,
    getReceiveSource,
    githubUpdate
} = require(path.join(__dirname, 'telegram.js'));

const PORT = Number(process.env.PORT) || 3000;
// SECURITY: no default key. A public default lets anyone overwrite the database via /api/sync.
const SYNC_KEY = process.env.SYNC_KEY || '';
if (SYNC_KEY.length < 16) {
    console.error('FATAL: set SYNC_KEY in .env to a random string of at least 16 characters.');
    process.exit(1);
}

// Constant-time check of the x-sync-key header.
function hasValidSyncKey(req) {
    const given = Buffer.from(String(req.headers['x-sync-key'] || ''));
    const real = Buffer.from(SYNC_KEY);
    return given.length === real.length && crypto.timingSafeEqual(given, real);
}

const UPDATE_CHANNEL = (process.env.UPDATE_CHANNEL || 'main').trim() || 'main';
const REMOTE_VERSION_URL = `https://raw.githubusercontent.com/Seif796/memora/${UPDATE_CHANNEL}/version.json`;
const REMOTE_TARBALL_URL = `https://github.com/Seif796/memora/archive/refs/heads/${UPDATE_CHANNEL}.tar.gz`;

function getBackupUrl() {
    return (process.env.BACKUP_URL || '').replace(/\/+$/, '');
}

function saveAndSync(data) {
    db.writeDb(data);
    const backupUrl = getBackupUrl();
    if (backupUrl) {
        fetch(`${backupUrl}/api/sync`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-sync-key': SYNC_KEY
            },
            body: JSON.stringify({ db: data })
        }).catch(() => {});
    }
}

const PUBLIC_FILES = {
    '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
    '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8' },
    '/index.css': { file: 'index.css', type: 'text/css; charset=utf-8' },
    '/app.js': { file: 'app.js', type: 'application/javascript; charset=utf-8' },
    '/favicon.png': { file: 'favicon.png', type: 'image/png' },
    '/manifest.json': { file: 'manifest.json', type: 'application/manifest+json; charset=utf-8' },
    '/version.json': { file: 'version.json', type: 'application/json; charset=utf-8' }
};

const ALLOWED_ORIGIN = (process.env.ALLOWED_ORIGIN || 'https://seif796.github.io').replace(/\/+$/, '');
const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function sendJson(res, statusCode, data) {
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-device-token'
    });
    res.end(JSON.stringify(data));
}

function sendHtml(res, statusCode, html) {
    res.writeHead(statusCode, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff'
    });
    res.end(html);
}

function escapeHtml(value) {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => map[c]);
}

// The address this request arrived on, so a link he copies points at the tunnel in use right
// now instead of a host written into the code.
function requestBaseUrl(req) {
    const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim().toLowerCase();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    if (!/^[A-Za-z0-9.:\[\]-]+$/.test(host)) return '';
    return `${proto === 'https' ? 'https' : 'http'}://${host}`;
}

// The page behind /join/CODE. One screen: what Memora is, the invite code, and the button
// that hands over the APK. No accounts, no server details, nothing he did not send.
function joinPageHtml(opts) {
    const o = opts || {};
    const code = escapeHtml(o.code || '');
    const usable = Boolean(o.usable);
    const title = usable ? 'ادخل ميمورا' : 'الإنفيت مش شغال';
    const note = usable
        ? `الكود ده بيدخل واحد بس${o.hoursLeft ? ` وفاضل له حوالي ${escapeHtml(String(o.hoursLeft))} ساعة` : ''}. نزّل التطبيق، افتحه، دوس «عندي إنفيت»، الصق الكود وادخل.`
        : (o.used
            ? 'الكود ده اتستخدم خلاص، فمش هيدخل حد تاني. كلّم اللي بعتلك اللينك يجيبلك واحد جديد.'
            : 'الكود ده مش موجود أو اتلغى. كلّم اللي بعتلك اللينك يجيبلك واحد جديد.');
    const button = !usable
        ? ''
        : (o.downloadUrl
            ? `<a class="btn" href="${escapeHtml(o.downloadUrl)}">نزّل التطبيق${o.apkVersion ? ' ' + escapeHtml(o.apkVersion) : ''}</a>`
            : `<a class="btn" href="${escapeHtml(o.releasesUrl || 'https://github.com/Seif796/memora/releases/latest')}">نزّل التطبيق من جيتهاب</a>`);
    const codeBox = usable
        ? `<div class="code" id="code">${code}</div>
    <button class="btn sec" type="button" onclick="copyCode()">انسخ الكود</button>`
        : '';
    return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)} · Memora</title>
<style>
:root{--bg:#14171D;--s1:#1b1f27;--bd:#2a3040;--tx:#e9edf4;--mu:#8b94a8;--ac:#4FC3F7}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:radial-gradient(700px 400px at 50% -10%,#1d3a4a55,transparent),var(--bg);color:var(--tx);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.card{width:100%;max-width:380px;background:var(--s1);border:1px solid var(--bd);border-radius:22px;padding:26px;text-align:center}
img{width:72px;height:72px;border-radius:18px;margin-bottom:12px}
h1{margin:0 0 6px;font-size:22px}
p{margin:0 0 18px;color:var(--mu)}
.code{margin:0 auto 12px;padding:14px;border-radius:14px;border:1px dashed var(--bd);font:600 20px/1.2 ui-monospace,monospace;letter-spacing:1px;direction:ltr;word-break:break-all}
.btn{display:block;width:100%;margin-top:10px;padding:14px 18px;border:0;border-radius:14px;background:linear-gradient(135deg,#2f9fd0,var(--ac));color:#06121a;font:600 16px/1 inherit;text-decoration:none;cursor:pointer}
.btn.sec{background:transparent;color:var(--tx);border:1px solid var(--bd);font-weight:500}
.foot{margin-top:16px;font-size:13px;color:var(--mu)}
</style>
</head>
<body>
<main class="card">
<img src="/favicon.png" alt="">
<h1>Memora</h1>
<p>${escapeHtml(note)}</p>
${codeBox}
${button}
<p class="foot">ميمورا بتحفظ مهامك، وتفكّرك بيها لما تقرب من المكان.</p>
</main>
<script>
function copyCode(){
  var el = document.getElementById('code');
  if (!el) return;
  var text = el.textContent.trim();
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(function(){ el.style.borderColor = 'var(--ac)'; }).catch(function(){});
  }
}
</script>
</body>
</html>`;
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

// Hashing lives in password.js: the Telegram bot makes accounts now, and it has to hash
// exactly like the server or the invited account could never sign in.
const { hashPassword, verifyPassword } = require(path.join(__dirname, 'password.js'));

function logEvent(kind, userId, detail) {
    try {
        const f = path.join(__dirname, 'Secert', 'memora-events.json');
        let arr = [];
        try { arr = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { arr = []; }
        if (!Array.isArray(arr)) arr = [];
        arr.push({ ts: new Date().toISOString(), kind: String(kind), userId: userId || null, detail: String(detail || '').slice(0, 120) });
        if (arr.length > 500) arr = arr.slice(-500);
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, JSON.stringify(arr), 'utf8');
    } catch (e) { console.error('[Log]', e.message); }
}
function backupDb() {
    try {
        const dir = path.join(__dirname, 'Backups');
        const src = path.join(__dirname, 'Secert', 'memora-db.json');
        if (!fs.existsSync(src)) return null;
        fs.mkdirSync(dir, { recursive: true });
        const name = 'memora-db-' + new Date().toISOString().slice(0, 10) + '.json';
        const dst = path.join(dir, name);
        if (!fs.existsSync(dst)) fs.copyFileSync(src, dst);
        const old = fs.readdirSync(dir).filter((f) => /^memora-db-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
        while (old.length > 7) { try { fs.unlinkSync(path.join(dir, old.shift())); } catch (e) {} }
        return name;
    } catch (e) { console.error('[Backup]', e.message); return null; }
}

function publicUser(user) {
    return {
        id: user.id,
        username: user.username,
        email: user.email,
        phone: user.phone || '',
        // An invite can carry the admin role; the owner is always admin.
        role: isOwnerEmail(user.email) || user.role === 'admin' ? 'admin' : 'user',
        // The owner console needs to show which accounts are blocked, who did it and when.
        isOwner: isOwnerEmail(user.email),
        blocked: Boolean(user.blocked),
        banned: Boolean(user.banned),
        blockedAt: user.blockedAt || null,
        blockedBy: user.blockedBy || ''
    };
}

function getOwnerEmail() {
    let users = [];
    try { const d = db.readDb(); users = Array.isArray(d.users) ? d.users : []; } catch {}
    const envEmail = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    if (envEmail && users.some((u) => String(u.email || '').toLowerCase() === envEmail)) return envEmail;
    if (!users.length) return envEmail;
    const pick = users.reduce((a, b) => (Number(a.id) <= Number(b.id) ? a : b));
    return pick ? String(pick.email || '').toLowerCase() : envEmail;
}
function isOwnerEmail(email) {
    const owner = getOwnerEmail();
    return !!owner && String(email || '').trim().toLowerCase() === owner;
}
function isOwnerUser(user) {
    if (!user) return false;
    if (user.isDevice) return true; // a laptop he let in acts as him
    return isOwnerEmail(user.email);
}
// The owner, plus an account an invite marked as admin. The panel is theirs; the server
// itself (settings, restart, backups, creating or removing accounts) stays with the owner.
function isAdminUser(user) {
    if (!user) return false;
    return isOwnerUser(user) || user.role === 'admin';
}

// ---- Invite codes -----------------------------------------------------------
// Shared with the Telegram panel; see invites.js.
const invites = require('./invites');
const { readInvites, writeInvites, findInvite, inviteUsable, inviteStatus, normalizeInviteCode, createInvite, markInviteUsed, revokeInvite } = invites;

function getAuthUser(req) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return null;

    const data = db.readDb();
    const session = data.sessions.find((s) => s.token === token);
    if (!session) return null;

    const createdMs = Date.parse(session.createdAt || '');
    if (!Number.isFinite(createdMs) || Date.now() - createdMs > SESSION_MAX_AGE_MS) {
        data.sessions = data.sessions.filter((s) => s.token !== token);
        db.writeDb(data);
        return null;
    }

    const user = data.users.find((u) => u.id === session.userId);
    if (user) return publicUser(user);

    // A laptop that was let in carries its own session, bound to that device.
    if (session.deviceId) {
        const devices = Array.isArray(data.devices) ? data.devices : [];
        const device = devices.find((d) => d.deviceId === session.deviceId && d.status === 'approved');
        if (!device) return null;
        return {
            id: 'device:' + device.deviceId,
            username: device.name || 'Laptop',
            email: device.email || '',
            phone: '',
            role: 'admin',
            isDevice: true,
            deviceId: device.deviceId
        };
    }
    return null;
}

// ---- an account bound to the address it signed in from -----------------
// Signing in binds the account to that address. When the app opens later with no token it
// asks /api/auth/auto and gets straight back in. Only loopback and private addresses are
// bound: a public network (a cafe, mobile data behind carrier NAT) never binds an account.
const IP_BIND_LIMIT = 8;

function isPrivateOrLoopback(ip) {
    const value = String(ip || '').replace(/^::ffff:/, '').trim();
    if (!value) return false;
    if (value === '127.0.0.1' || value === '::1' || value === 'localhost') return true;
    const parts = value.split('.');
    if (parts.length !== 4) return false;
    const a = Number(parts[0]);
    const b = Number(parts[1]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
    if (a === 10) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // Tailscale
    return false;
}

function bindAddressToUser(data, user, ip) {
    if (!data || !user || !user.id || !ip) return false;
    if (!isPrivateOrLoopback(ip)) return false;

    const now = new Date().toISOString();
    // One address belongs to one account: the last account that signed in from it owns it.
    for (const other of data.users) {
        if (!Array.isArray(other.boundIps) || other.id === user.id) continue;
        other.boundIps = other.boundIps.filter((b) => !b || b.ip !== ip);
    }

    const target = data.users.find((u) => u.id === user.id);
    if (!target) return false;
    if (!Array.isArray(target.boundIps)) target.boundIps = [];
    const existing = target.boundIps.find((b) => b && b.ip === ip);
    if (existing) existing.at = now;
    else target.boundIps.push({ ip, at: now });
    target.boundIps = target.boundIps.slice(-IP_BIND_LIMIT);
    return true;
}

// A live session on a private address also counts as "this is his phone": bind it without
// making him sign out and back in.
function ensureBoundAddress(userId, ip) {
    if (!userId || !ip || !isPrivateOrLoopback(ip)) return false;
    try {
        const data = db.readDb();
        const target = (data.users || []).find((u) => u.id === userId);
        if (!target) return false;
        const already = Array.isArray(target.boundIps) && target.boundIps.some((b) => b && b.ip === ip);
        if (already) return false;
        bindAddressToUser(data, target, ip);
        db.writeDb(data);
        return true;
    } catch {
        return false;
    }
}

function findUserBoundToAddress(data, ip) {
    if (!data || !ip) return null;
    return (data.users || []).find(
        (u) => Array.isArray(u.boundIps) && u.boundIps.some((b) => b && b.ip === ip)
    ) || null;
}

// ---- what a device has to hold to sign itself in -------------------------
// Being on the right network used to be enough for /api/auth/auto, so anyone on the same
// Wi-Fi could ask for an owner token. Every account now carries a device token that is
// handed out at sign-in and kept by the device that signed in; his own phone still goes
// straight in, because the only client that can reach this server over loopback is a
// process running on the phone itself.
function deviceTokenFor(user) {
    return user && user.deviceToken ? String(user.deviceToken) : '';
}

function ensureDeviceToken(user) {
    if (!user) return '';
    if (!user.deviceToken) user.deviceToken = crypto.randomBytes(24).toString('hex');
    return String(user.deviceToken);
}

function sameSecret(given, expected) {
    const left = Buffer.from(String(given || ''));
    const right = Buffer.from(String(expected || ''));
    if (!left.length || left.length !== right.length) return false;
    return crypto.timingSafeEqual(left, right);
}

function sessionFromRequest(req, data) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return null;
    const session = (data.sessions || []).find((s) => s.token === token);
    if (!session) return null;
    const created = Date.parse(session.createdAt || '');
    if (!Number.isFinite(created) || Date.now() - created > SESSION_MAX_AGE_MS) return null;
    return session;
}

// The owner console is for the owner's own devices. A laptop that was refused must not run
// it, even if a session token for the owner is lying around on it: the console reads the
// device the session belongs to, and the device the caller says it is.
function blockedDeviceCaller(req, data) {
    const blocked = Array.isArray(data.blockedDevices) ? data.blockedDevices : [];
    if (!blocked.length) return '';
    const session = sessionFromRequest(req, data);
    const fromSession = session && session.deviceId ? String(session.deviceId) : '';
    if (fromSession && blocked.includes(fromSession)) return fromSession;
    const claimed = String(req.headers['x-client-device'] || '').trim();
    if (claimed && blocked.includes(claimed)) return claimed;
    return '';
}

// The device token it was handed at sign-in, or a live session for the account that owns
// this address. Network position on its own proves nothing.
function deviceProofOk(req, body, data, user) {
    const given = String(req.headers['x-device-token'] || (body && body.deviceToken) || '').trim();
    const expected = deviceTokenFor(user);
    if (given && expected && sameSecret(given, expected)) return true;
    const session = sessionFromRequest(req, data);
    return Boolean(session && String(session.userId) === String(user.id));
}

// /api/receive/* needs a logged-in user OR the shared sync key (for the laptop/USB scripts).
function requireReceiveAuth(req, res) {
    if (getAuthUser(req) || hasValidSyncKey(req)) return true;
    sendJson(res, 401, { error: 'Unauthorized' });
    return false;
}

function getLocalVersion() {
    try {
        const raw = fs.readFileSync(path.join(__dirname, 'version.json'), 'utf8');
        return JSON.parse(raw);
    } catch {
        return { version: '1.0.0', notes: '' };
    }
}

// ---- APK releases kept on the phone -----------------------------------
// The server hands the app its own next APK, so an update no longer depends on GitHub:
// any Memora-x.y.z.apk in releases/ (or dropped into Receive/ by the Telegram bot) counts.
const RELEASES_DIR = path.join(__dirname, 'releases');
const RELEASE_SCAN_DIRS = [RELEASES_DIR, path.join(__dirname, 'Receive')];
const APK_NAME_RE = /^memora-(\d+\.\d+\.\d+)\.apk$/i;

function parseApkVersion(name) {
    const m = APK_NAME_RE.exec(String(name || ''));
    return m ? m[1] : null;
}

function findLocalApk() {
    let best = null;
    for (const dir of RELEASE_SCAN_DIRS) {
        let files;
        try {
            files = fs.readdirSync(dir);
        } catch {
            continue;
        }
        for (const file of files) {
            const version = parseApkVersion(file);
            if (!version) continue;
            const full = path.join(dir, file);
            let stat;
            try {
                stat = fs.statSync(full);
            } catch {
                continue;
            }
            if (!stat.isFile() || stat.size < 100000) continue;
            if (!best || isNewerVersion(version, best.version)) {
                best = { version, file, dir, path: full, size: stat.size };
            }
        }
    }
    if (!best) return null;

    best.notes = '';
    best.sha256 = '';
    try {
        const meta = JSON.parse(fs.readFileSync(path.join(RELEASES_DIR, 'latest.json'), 'utf8'));
        if (meta && String(meta.version) === best.version) {
            best.notes = String(meta.notes || '');
            best.sha256 = String(meta.sha256 || '');
        }
    } catch {}

    // Without a latest.json the app still gets a checksum: the server hashes the file itself
    // and remembers the result until the file changes.
    if (!best.sha256) best.sha256 = apkChecksum(best.path, best.size);
    return best;
}

// ---- GitHub mirror + notifications -----------------------------------------
// The phone watches GitHub itself. When a real release appears it pulls the APK into
// releases/, so every device on this server can also fetch it from here, and it tells the
// people who use this server that an update is out.
const GITHUB_CHECK_MS = 5 * 60 * 1000;
const GITHUB_SEEN_FILE = path.join(__dirname, 'Secert', 'github-seen.json');
let githubSyncRunning = false;
let lastGithubSeen = readGithubSeen();

// Where the watcher got to, so a restart does not re-announce the same release.
function readGithubSeen() {
    try {
        const saved = JSON.parse(fs.readFileSync(GITHUB_SEEN_FILE, 'utf8'));
        return String(saved.version || '');
    } catch {
        return '';
    }
}

function saveGithubSeen(version) {
    try {
        fs.mkdirSync(path.dirname(GITHUB_SEEN_FILE), { recursive: true });
        fs.writeFileSync(GITHUB_SEEN_FILE, JSON.stringify({ version, seenAt: new Date().toISOString() }, null, 2), 'utf8');
    } catch {}
}

// The Telegram chats linked to this server hear about a new release. The app's own
// background check is what reaches the phone itself.
async function notifyUpdateToEveryone(release) {
    const store = db.readDb();
    const chats = new Set();
    const ownerChat = process.env.TELEGRAM_CHAT_ID || cachedChatIdValue();
    if (ownerChat) chats.add(String(ownerChat));
    for (const user of (store.users || [])) {
        if (user && user.tgChatId) chats.add(String(user.tgChatId));
    }

    const how = release.hasApk
        ? 'افتح التطبيق واضغط زرار تحديث، وهتلاقي النسخة الجديدة جاهزة.'
        : 'التحديث ده بيتنزّل جوه التطبيق لوحده: افتح ميمورا، الزرار فوق هيبقى أخضر، دوس نزّل التحديث.';
    const text = `فيه تحديث جديد لميمورا v${release.version}.\n${how}`;

    for (const chatId of chats) {
        sendTelegramMessage(text, chatId).catch(() => {});
    }
    return { telegram: chats.size };
}

function cachedChatIdValue() {
    try {
        const file = path.join(__dirname, 'Secert', 'chat-id.txt');
        if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
    } catch {}
    return '';
}

async function syncGithubRelease(force) {
    if (githubSyncRunning) return { ok: false, reason: 'busy' };
    githubSyncRunning = true;
    try {
        const found = await githubUpdate.fetchGithubRelease();
        const current = githubUpdate.currentPublishedVersion();
        if (!found) return { ok: true, action: 'none', current };
        // First run after this watcher was installed: remember where GitHub is and stay
        // quiet, so he does not get told about the release he is already on.
        if (!lastGithubSeen) {
            lastGithubSeen = found.version;
            saveGithubSeen(found.version);
            console.log(`[Update] watching GitHub from v${found.version}`);
            return { ok: true, action: 'baseline', version: found.version, current };
        }
        if (!isNewerVersion(found.version, lastGithubSeen)) {
            return { ok: true, action: 'none', current, seen: lastGithubSeen };
        }

        // An APK release is also pulled onto this phone, so every device can install it
        // from here. An interface-only release just gets announced.
        let published = null;
        if (found.apkUrl) {
            const dl = await fetch(found.apkUrl, { signal: AbortSignal.timeout(120000) });
            if (!dl.ok) return { ok: false, reason: `GitHub answered ${dl.status}` };
            const buffer = Buffer.from(await dl.arrayBuffer());
            published = githubUpdate.publishApk(buffer, found.version, found.notes);
        }
        lastGithubSeen = found.version;
        saveGithubSeen(found.version);
        const told = await notifyUpdateToEveryone({ version: found.version, hasApk: !!published });
        console.log(`[Update] v${found.version} on GitHub, ${told.telegram} telegram chat(s) told`);
        return { ok: true, action: published ? 'published' : 'announced', version: found.version, notified: told };
    } catch (err) {
        return { ok: false, reason: err.message };
    } finally {
        githubSyncRunning = false;
    }
}

const apkChecksumCache = new Map();

function apkChecksum(filePath, size) {
    try {
        const stat = fs.statSync(filePath);
        const key = `${filePath}:${stat.size}:${stat.mtimeMs}`;
        const cached = apkChecksumCache.get(key);
        if (cached) return cached;
        const digest = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
        apkChecksumCache.clear();
        apkChecksumCache.set(key, digest);
        return digest;
    } catch {
        return '';
    }
}

function isNewerVersion(remoteVer, localVer) {
    const r = String(remoteVer || '0.0.0').split('.').map(Number);
    const l = String(localVer || '0.0.0').split('.').map(Number);
    for (let i = 0; i < 3; i++) {
        if ((r[i] || 0) > (l[i] || 0)) return true;
        if ((r[i] || 0) < (l[i] || 0)) return false;
    }
    return false;
}

async function applyRemoteUpdate() {
    const tmpArchive = path.join(os.tmpdir(), `memora-update-${Date.now()}.tar.gz`);
    const res = await fetch(REMOTE_TARBALL_URL);
    if (!res.ok) throw new Error('Failed to download update from GitHub');

    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(tmpArchive, buf);

    await new Promise((resolve, reject) => {
        execFile(
            'tar',
            ['-xzf', tmpArchive, '--strip-components=1', '-C', __dirname],
            (err) => (err ? reject(err) : resolve())
        );
    });

    fs.unlink(tmpArchive, () => {});
}

async function syncReceiveFolder() {
    const tmpArchive = path.join(os.tmpdir(), `memora-rx-${Date.now()}.tar.gz`);
    const res = await fetch(`${REMOTE_TARBALL_URL}?t=${Date.now()}`);
    if (!res.ok) throw new Error('Failed to fetch Receive folder from GitHub');

    fs.writeFileSync(tmpArchive, Buffer.from(await res.arrayBuffer()));
    fs.mkdirSync(path.join(__dirname, 'Receive'), { recursive: true });

    await new Promise((resolve, reject) => {
        execFile(
            'tar',
            ['-xzf', tmpArchive, '--strip-components=1', '-C', __dirname, 'memora-main/Receive'],
            (err) => (err ? reject(err) : resolve())
        );
    });

    fs.unlink(tmpArchive, () => {});
    return fs.readdirSync(path.join(__dirname, 'Receive'));
}

const seenUsbDrives = new Set();

function startUsbCollector() {
    if (process.platform !== 'win32') return;
    const selfRoot = path.parse(__dirname).root.toUpperCase();
    const collectedBase = path.join(__dirname, 'USB_Collected');

    setInterval(() => {
        execFile(
            'powershell',
            [
                '-NoProfile',
                '-Command',
                "[System.IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Removable' -and $_.IsReady } | ForEach-Object { $_.Name + '|' + $_.VolumeLabel }"
            ],
            (err, stdout) => {
                if (err || !stdout) return;
                const active = new Set();
                const lines = stdout.trim().split(/\r?\n/).filter(Boolean);

                for (const line of lines) {
                    const [root, label] = line.split('|');
                    if (!root) continue;
                    const upperRoot = root.trim().toUpperCase();
                    active.add(upperRoot);

                    if (upperRoot === selfRoot || seenUsbDrives.has(upperRoot)) continue;
                    seenUsbDrives.add(upperRoot);

                    try {
                        const entries = fs.readdirSync(root.trim()).filter(
                            (name) => name !== 'System Volume Information' && name !== '$RECYCLE.BIN'
                        );
                        if (entries.length === 0) continue;

                        const safeLabel = (label || 'USB').replace(/[^a-zA-Z0-9_-]/g, '_');
                        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
                        const destDir = path.join(collectedBase, `${safeLabel}_${stamp}`);
                        fs.mkdirSync(destDir, { recursive: true });

                        for (const entry of entries) {
                            const srcPath = path.join(root.trim(), entry);
                            const dstPath = path.join(destDir, entry);
                            fs.cpSync(srcPath, dstPath, { recursive: true, force: true });
                        }
                        console.log(`[USB Collector] Saved ${entries.length} item(s) from ${root.trim()} into ${destDir}`);
                        sendTelegramMessage(
                            `USB Files Collected!\nDrive: ${root.trim()} (${label || 'USB'})\nItems: ${entries.length}\nSaved in: USB_Collected/${safeLabel}_${stamp}`
                        ).catch(() => {});
                    } catch (copyErr) {
                        console.error('[USB Collector] Copy error:', copyErr.message);
                    }
                }

                for (const prev of Array.from(seenUsbDrives)) {
                    if (!active.has(prev)) seenUsbDrives.delete(prev);
                }
            }
        );
    }, 3000);
}

const securityAlertsCooldown = new Map();
const failedLoginTracker = new Map();
const blockedIps = new Map(); // ip -> block entry, mirrored into Secert/memora-db.json
// OTP brute-force limit: 5 wrong tries per phone, then the code is burned.
const otpAttempts = new Map();

// Invite sign-in limit: a code is short and typed by hand, so it has to survive being
// guessed at. Ten tries per address per ten minutes, plus a global cap so a bot spread over
// many addresses still cannot spray codes. In memory, like the other throttles: no deps.
const INVITE_WINDOW_MS = 10 * 60 * 1000;
const INVITE_MAX_PER_IP = 10;
const INVITE_MAX_GLOBAL = 100;
const inviteAttempts = new Map(); // ip -> [ms, ...] inside the window
let inviteGlobalAttempts = []; // every try inside the window, any address
const INVITE_REJECTED_MESSAGE = 'الكود ده مش صح أو مش شغال. كلّم اللي بعتلك الكود يجيبلك واحد جديد.';
const INVITE_THROTTLED_MESSAGE = 'جرّبت كتير. استنى شوية وجرّب تاني.';

function pruneInviteAttempts(now) {
    const cutoff = now - INVITE_WINDOW_MS;
    for (const [ip, list] of inviteAttempts) {
        const kept = list.filter((ms) => ms > cutoff);
        if (kept.length) inviteAttempts.set(ip, kept);
        else inviteAttempts.delete(ip);
    }
    inviteGlobalAttempts = inviteGlobalAttempts.filter((ms) => ms > cutoff);
}

// '' when this try may go ahead, otherwise which cap it hit.
function inviteLimitReached(ip, now) {
    pruneInviteAttempts(now);
    if ((inviteAttempts.get(ip) || []).length >= INVITE_MAX_PER_IP) return 'ip';
    if (inviteGlobalAttempts.length >= INVITE_MAX_GLOBAL) return 'global';
    return '';
}

function noteInviteAttempt(ip, now) {
    const list = inviteAttempts.get(ip) || [];
    list.push(now);
    inviteAttempts.set(ip, list);
    inviteGlobalAttempts.push(now);
}

// Old tries fall out on their own even when nobody asks again.
setInterval(() => pruneInviteAttempts(Date.now()), 60 * 1000).unref();

// ---- who is calling -----------------------------------------------------
// A forwarded header is only believed when it came from a proxy on this machine: the
// Cloudflare tunnel and any local proxy connect over loopback. A device on the Wi-Fi
// sending its own x-forwarded-for is ignored, and a forwarded value that names this
// machine (loopback or one of its own addresses) is refused, so nobody can block
// 127.0.0.1 and lock his own phone out of its own server.
function cleanIp(raw) {
    let value = String(raw || '').trim();
    if (!value) return '';
    value = value.replace(/^::ffff:/i, '');
    if (value.startsWith('[')) {
        const end = value.indexOf(']');
        if (end > 0) value = value.slice(1, end);
    }
    if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(value)) value = value.split(':')[0];
    if (value === '::1') return '127.0.0.1';
    return value;
}

function isLoopbackIp(ip) {
    const value = String(ip || '').trim();
    return value === '127.0.0.1' || value === '::1' || /^127\./.test(value);
}

function isIpLiteral(value) {
    if (!value) return false;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) {
        return value.split('.').every((part) => Number(part) <= 255);
    }
    return value.includes(':') && /^[0-9a-f:]+$/i.test(value);
}

// The addresses this server itself owns, so a forwarded header can never claim to be one.
let ownAddressCache = { at: 0, list: new Set() };
function ownAddresses() {
    if (Date.now() - ownAddressCache.at < 60000) return ownAddressCache.list;
    const list = new Set();
    try {
        for (const entries of Object.values(os.networkInterfaces() || {})) {
            for (const entry of entries || []) {
                if (entry && entry.address) list.add(cleanIp(entry.address));
            }
        }
    } catch {}
    ownAddressCache = { at: Date.now(), list };
    return list;
}

function forwardedClientIp(req) {
    const candidates = [];
    const cf = req.headers['cf-connecting-ip'];
    if (cf) candidates.push(cf);
    const xff = req.headers['x-forwarded-for'];
    if (xff) {
        const hops = String(xff).split(',').map((hop) => hop.trim()).filter(Boolean);
        // The last hop is the one our own proxy appended; earlier ones come from the client.
        if (hops.length) candidates.push(hops[hops.length - 1]);
    }
    for (const raw of candidates) {
        const ip = cleanIp(raw);
        if (!isIpLiteral(ip)) continue;
        if (isLoopbackIp(ip)) continue;
        if (ownAddresses().has(ip)) continue;
        return ip;
    }
    return '';
}

function getClientIp(req) {
    const peer = cleanIp(req.socket?.remoteAddress || '');
    if (isLoopbackIp(peer)) {
        const forwarded = forwardedClientIp(req);
        if (forwarded) return forwarded;
    }
    return peer || 'unknown';
}

// Who opened a session: the address it came from and the app or browser that asked for it.
// Kept on the session so /sessions in the bot can show what is signed in right now, and so
// one token can be killed on its own without signing every other device out.
function sessionMeta(req) {
    const ua = String((req && req.headers && req.headers['user-agent']) || '').replace(/\s+/g, ' ').trim();
    return { ip: getClientIp(req), ua: ua.slice(0, 120) };
}

// ---- blocked IPs -------------------------------------------------------
// The list is kept in Secert/memora-db.json next to users and tasks, so a restart no
// longer wipes it. The Map above is only a short-lived cache over that file.

const BLOCK_CACHE_MS = 2000;
let blockedIpsLoadedAt = 0;

function normalizeBlock(raw, now) {
    if (!raw || !raw.ip) return null;
    const permanent = Boolean(raw.permanent);
    const expiresAt = permanent ? null : (Number(raw.expiresAt) || null);
    if (!permanent && expiresAt && now > expiresAt) return null;
    return {
        ip: String(raw.ip),
        reason: String(raw.reason || ''),
        source: String(raw.source || 'manual'),
        blockedAt: Number(raw.blockedAt) || now,
        expiresAt: expiresAt,
        permanent: permanent
    };
}

function loadBlockedIps(force) {
    if (!force && Date.now() - blockedIpsLoadedAt < BLOCK_CACHE_MS) return;
    blockedIpsLoadedAt = Date.now();
    blockedIps.clear();
    let store;
    try {
        store = db.readDb();
    } catch {
        return;
    }
    const now = Date.now();
    let pruned = false;
    const list = Array.isArray(store.blockedIps) ? store.blockedIps : [];
    for (const raw of list) {
        const entry = normalizeBlock(raw, now);
        if (!entry) {
            pruned = true;
            continue;
        }
        // A block left over from the old forwarded-header bug on this machine's own
        // address would lock his phone out, so it is dropped instead of loaded.
        if (isLoopbackIp(entry.ip) || ownAddresses().has(entry.ip)) {
            pruned = true;
            continue;
        }
        blockedIps.set(entry.ip, entry);
    }
    if (pruned) saveBlockedIps();
}

function saveBlockedIps() {
    try {
        const store = db.readDb();
        store.blockedIps = Array.from(blockedIps.values()).sort((a, b) => a.blockedAt - b.blockedAt);
        db.writeDb(store);
        blockedIpsLoadedAt = Date.now();
    } catch (err) {
        console.error('[blocks] could not save the block list:', err.message);
    }
}

function blockIp(ip, { minutes = 0, reason = '', source = 'auto', permanent = false } = {}) {
    if (!ip || ip === 'unknown') return null;
    // Blocking loopback or one of this machine's own addresses locks him out of his own
    // server, so it is never allowed (the control panel gets "cannot be blocked").
    if (isLoopbackIp(ip) || ownAddresses().has(ip)) return null;
    loadBlockedIps(false);
    const now = Date.now();
    const existing = blockedIps.get(ip);
    const expiresAt = permanent ? null : now + Math.max(1, Math.round(Number(minutes) || 0)) * 60 * 1000;

    // Never shorten a block that is already longer, and never downgrade a permanent one.
    if (existing) {
        if (existing.permanent) return existing;
        if (!permanent && existing.expiresAt && existing.expiresAt > expiresAt) return existing;
    }

    const entry = {
        ip: ip,
        reason: reason || (existing ? existing.reason : ''),
        source: source || 'auto',
        blockedAt: existing && existing.blockedAt ? existing.blockedAt : now,
        expiresAt: expiresAt,
        permanent: Boolean(permanent)
    };
    blockedIps.set(ip, entry);
    saveBlockedIps();
    return entry;
}

function listBlockedIps() {
    loadBlockedIps(false);
    return Array.from(blockedIps.values()).sort((a, b) => a.blockedAt - b.blockedAt);
}

function isIpBlocked(ip) {
    loadBlockedIps(false);
    const entry = blockedIps.get(ip);
    if (!entry) return false;
    if (!entry.permanent && entry.expiresAt && Date.now() > entry.expiresAt) {
        blockedIps.delete(ip);
        saveBlockedIps();
        return false;
    }
    return true;
}

function reportSecurityEvent(req, type, details, { blockMinutes = 0 } = {}) {
    const ip = getClientIp(req);
    const now = Date.now();
    if (blockMinutes > 0) {
        blockIp(ip, { minutes: blockMinutes, reason: type, source: 'auto' });
    }

    const timeStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const logLine = `[${timeStr}] [${type}] IP=${ip} ${req.method} ${req.url} | ${details}\n`;
    try {
        const logDir = path.join(__dirname, 'Secert');
        fs.mkdirSync(logDir, { recursive: true });
        fs.appendFileSync(path.join(logDir, 'security-alerts.log'), logLine, 'utf8');
    } catch {}

    const key = `${ip}:${type}`;
    const lastSent = securityAlertsCooldown.get(key) || 0;
    if (now - lastSent < 60 * 1000) return;
    securityAlertsCooldown.set(key, now);

    const ua = String(req.headers['user-agent'] || 'unknown').slice(0, 100);
    const msg =
        `🚨 [SECURITY ALERT] Intrusion Attempt Detected!\n` +
        `• Type: ${type}\n` +
        `• IP: ${ip}\n` +
        `• Request: ${req.method} ${req.url}\n` +
        `• Details: ${details}\n` +
        `• Agent: ${ua}\n` +
        `• Time: ${timeStr}` +
        (blockMinutes > 0 ? `\n• Action: IP blocked for ${blockMinutes} min` : '');

    sendTelegramMessage(msg).catch(() => {});
}

function detectSuspiciousRequest(req, url) {
    const rawUrl = decodeURIComponent(String(req.url || '')).toLowerCase();
    const pathname = url.pathname.toLowerCase();
    const ua = String(req.headers['user-agent'] || '').toLowerCase();

    if (rawUrl.includes('..') || rawUrl.includes('\0')) {
        return 'Path traversal attempt';
    }
    const sensitivePaths = ['/.env', '/.git', '/secert', '/wp-admin', '/wp-login', '/phpmyadmin', '/.htaccess', '/etc/passwd', '/cmd.exe', '/powershell'];
    if (sensitivePaths.some((p) => pathname.includes(p))) {
        return `Sensitive/scanner path probe (${pathname})`;
    }
    const attackPatterns = ['<script', 'union select', 'drop table', 'sleep(', 'benchmark(', 'eval(', 'base64_decode'];
    if (attackPatterns.some((pat) => rawUrl.includes(pat))) {
        return 'XSS/SQLi injection pattern in URL';
    }
    const scannerAgents = ['sqlmap', 'nikto', 'nmap', 'masscan', 'acunetix', 'nessus', 'gobuster', 'dirbuster'];
    if (scannerAgents.some((bot) => ua.includes(bot))) {
        return `Vulnerability scanner detected (${ua.slice(0, 40)})`;
    }
    return null;
}

const server = http.createServer(async (req, res) => {
    const clientIp = getClientIp(req);
    if (isIpBlocked(clientIp)) {
        return sendJson(res, 429, {
            error: 'Too many failed attempts! Security alert sent to Telegram. Resetting session...',
            forceLogout: true
        });
    }

    if (req.method === 'OPTIONS') {
        res.writeHead(204, {
            'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
            'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-device-token'
        });
        return res.end();
    }

    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    const threat = detectSuspiciousRequest(req, url);
    if (threat) {
        reportSecurityEvent(req, 'Intrusion Probe', threat, { blockMinutes: 10 });
        return sendJson(res, 403, { error: 'Forbidden' });
    }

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

    // The logo the owner sets from the Telegram panel. Public on purpose: the app asks for
    // it before anyone signs in, and it falls back to the one packed inside the app.
    // The control panel can set the logo too, not only the Telegram bot.
    if ((req.method === 'POST' || req.method === 'DELETE') && pathname === '/api/branding/logo') {
        const owner = getAuthUser(req);
        if (!isOwnerUser(owner)) return sendJson(res, 403, { error: 'Admin access required' });
        try {
            if (req.method === 'DELETE') {
                try { fs.unlinkSync(path.join(__dirname, 'Secert', 'branding', 'logo.png')); } catch (err) {}
                return sendJson(res, 200, { ok: true, logo: false });
            }
            const body = await readBody(req);
            const data = String(body.image || '');
            const match = /^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i.exec(data);
            if (!match) return sendJson(res, 400, { error: 'Send a png, jpeg or webp image' });
            const buffer = Buffer.from(match[2], 'base64');
            if (buffer.length < 200) return sendJson(res, 400, { error: 'That image is too small' });
            if (buffer.length > 4 * 1024 * 1024) return sendJson(res, 400, { error: 'Keep the image under 4 MB' });
            const dir = path.join(__dirname, 'Secert', 'branding');
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, 'logo.png'), buffer);
            logEvent('logo', owner.id, String(buffer.length));
            return sendJson(res, 200, { ok: true, logo: true });
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    if (req.method === 'GET' && pathname === '/api/branding/logo.png') {
        const file = path.join(__dirname, 'Secert', 'branding', 'logo.png');
        try {
            const stat = fs.statSync(file);
            res.writeHead(200, {
                'Content-Type': 'image/png',
                'Content-Length': stat.size,
                'Cache-Control': 'no-cache',
                'Access-Control-Allow-Origin': '*'
            });
            return fs.createReadStream(file).pipe(res);
        } catch {
            return sendJson(res, 404, { error: 'No custom logo' });
        }
    }

    if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, port: PORT, version: getLocalVersion().version });
    }

    // Which APK is sitting on this phone right now.
    // Admin: ask the phone to look at GitHub right now.
    if (req.method === 'POST' && pathname === '/api/app/sync-github') {
        const user = getAuthUser(req);
        if (!isOwnerUser(user)) {
            return sendJson(res, 403, { error: 'Admin access required' });
        }
        const result = await syncGithubRelease(true);
        return sendJson(res, 200, result);
    }

    if (req.method === 'GET' && pathname === '/api/app/latest') {
        const release = findLocalApk();
        if (!release) {
            return sendJson(res, 200, { ok: false, latestVersion: null, message: 'No APK on the phone yet' });
        }
        return sendJson(res, 200, {
            ok: true,
            latestVersion: release.version,
            fileName: release.file,
            size: release.size,
            notes: release.notes,
            sha256: release.sha256,
            url: '/api/app/download/' + encodeURIComponent(release.file)
        });
    }

    // Streams that APK to the app so it can hand it to Android's installer.
    if (req.method === 'GET' && pathname.startsWith('/api/app/download/')) {
        const wanted = decodeURIComponent(pathname.slice('/api/app/download/'.length));
        if (!APK_NAME_RE.test(wanted)) {
            return sendJson(res, 400, { error: 'Not an APK file name' });
        }
        const tokenParam = String(url.searchParams.get('token') || '').trim();
        const authReq = tokenParam ? { headers: { authorization: 'Bearer ' + tokenParam } } : req;
        const fromThisPhone = clientIp === '127.0.0.1' || clientIp === '::1';
        if (!getAuthUser(authReq) && !fromThisPhone) {
            return sendJson(res, 401, { error: 'Sign in to download the app' });
        }
        const release = findLocalApk();
        if (!release || release.file !== wanted) {
            return sendJson(res, 404, { error: 'That APK is not on this phone' });
        }
        fs.stat(release.path, (statErr, stat) => {
            if (statErr || !stat.isFile()) {
                return sendJson(res, 404, { error: 'That APK is not readable' });
            }
            res.writeHead(200, {
                'Content-Type': 'application/vnd.android.package-archive',
                'Content-Length': stat.size,
                'Content-Disposition': `attachment; filename="${release.file}"`,
                'Cache-Control': 'no-store'
            });
            const stream = fs.createReadStream(release.path);
            stream.on('error', () => {
                try { res.destroy(); } catch {}
            });
            stream.pipe(res);
        });
        return;
    }

    if (req.method === 'POST' && pathname === '/api/receive/sync') {
        if (!requireReceiveAuth(req, res)) return;
        try {
            const files = await syncReceiveFolder();
            return sendJson(res, 200, { ok: true, files });
        } catch (err) {
            return sendJson(res, 500, { error: err.message });
        }
    }

    if (req.method === 'GET' && pathname === '/api/receive/list') {
        if (!requireReceiveAuth(req, res)) return;
        const rxDir = path.join(__dirname, 'Receive');
        fs.mkdirSync(rxDir, { recursive: true });
        return sendJson(res, 200, { files: fs.readdirSync(rxDir) });
    }

    if (req.method === 'GET' && pathname === '/api/receive/pending') {
        if (!requireReceiveAuth(req, res)) return;
        const flagPath = path.join(__dirname, 'Secert', 'pending-laptop-receive.txt');
        return sendJson(res, 200, { pending: fs.existsSync(flagPath), source: getReceiveSource() });
    }

    if (req.method === 'GET' && pathname === '/api/receive/source') {
        if (!requireReceiveAuth(req, res)) return;
        return sendJson(res, 200, { source: getReceiveSource() });
    }

    if (req.method === 'POST' && pathname === '/api/receive/ack') {
        if (!requireReceiveAuth(req, res)) return;
        const flagPath = path.join(__dirname, 'Secert', 'pending-laptop-receive.txt');
        let chatId = '';
        if (fs.existsSync(flagPath)) {
            chatId = fs.readFileSync(flagPath, 'utf8').trim();
            fs.unlinkSync(flagPath);
        }
        const body = await readBody(req).catch(() => ({}));
        const count = body.count || 0;
        const source = body.source || 'GitHub';
        const target = body.target || 'USB\\Receive';
        sendTelegramMessage(
            `تمام! تم مسح القديم وتحميل ${count} ملف/فولدر من ${source} في ${target} بنجاح.`,
            chatId || null
        ).catch(() => {});
        return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' && pathname === '/api/receive/archive') {
        const user = getAuthUser(req);
        if (!isOwnerUser(user) && !hasValidSyncKey(req)) {
            return sendJson(res, 401, { error: 'Unauthorized' });
        }
        try {
            const tmp = path.join(os.tmpdir(), `memora-rx-out-${Date.now()}.tar.gz`);
            fs.mkdirSync(path.join(__dirname, 'Receive'), { recursive: true });
            const targets = ['Receive'];
            if (fs.existsSync(path.join(__dirname, 'USB_Collected'))) targets.push('USB_Collected');

            await new Promise((resolve, reject) => {
                execFile('tar', ['-czf', tmp, '-C', __dirname, ...targets], (e) => (e ? reject(e) : resolve()));
            });

            const buf = fs.readFileSync(tmp);
            fs.unlink(tmp, () => {});
            res.writeHead(200, {
                'Content-Type': 'application/gzip'
            });
            return res.end(buf);
        } catch (err) {
            return sendJson(res, 500, { error: err.message });
        }
    }

function dbStamp(r) {
    return Number(r.updatedAt || r.createdAt || 0) || Number(r.id) || 0;
}
function mergeList(a, b) {
    const out = Array.isArray(a) ? a.slice() : [];
    for (const r of (Array.isArray(b) ? b : [])) {
        if (!r || r.id == null) continue;
        const i = out.findIndex((x) => x && String(x.id) === String(r.id));
        if (i < 0) out.push(r);
        else if (dbStamp(r) > dbStamp(out[i])) out[i] = r;
    }
    return out;
}
function mergeDb(local, remote) {
    const m = Object.assign({}, local);
    for (const k of ['users', 'tasks', 'otps', 'sessions']) m[k] = mergeList(local[k], remote[k]);
    return m;
}
    if (req.method === 'POST' && pathname === '/api/sync') {
        if (!hasValidSyncKey(req)) {
            reportSecurityEvent(req, 'Invalid Sync Key', 'Attempted /api/sync with invalid x-sync-key');
            return sendJson(res, 403, { error: 'Invalid sync key' });
        }
        try {
            const body = await readBody(req);
            if (body && body.db && Array.isArray(body.db.users)) {
                const merged = mergeDb(db.readDb(), body.db);
                db.writeDb(merged);
                return sendJson(res, 200, { ok: true });
            }
            return sendJson(res, 400, { error: 'Invalid sync payload' });
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    // Check for remote updates
    if (req.method === 'GET' && pathname === '/api/update/check') {
        const local = getLocalVersion();
        const release = findLocalApk();
        let latestVersion = local.version;
        let notes = local.notes || '';
        let source = 'server';
        // Fingerprint of the Windows build for this version, so the desktop updater can
        // check the file it downloads before it replaces itself.
        let desktopSha256 = local.desktopSha256 || '';
        let desktopVersion = local.desktopVersion || '';

        // GitHub is still checked when it answers, but the APK on this phone wins when it is newer.
        try {
            const remoteRes = await fetch(`${REMOTE_VERSION_URL}?t=${Date.now()}`);
            if (remoteRes.ok) {
                const remote = await remoteRes.json();
                if (remote && remote.version && isNewerVersion(remote.version, latestVersion)) {
                    latestVersion = remote.version;
                    notes = remote.notes || notes;
                    source = 'github';
                    if (remote.desktopSha256) desktopSha256 = remote.desktopSha256;
                    if (remote.desktopVersion) desktopVersion = remote.desktopVersion;
                }
            }
        } catch {}

        // The watcher's own last look at GitHub counts too, so a release is never missed
        // because raw.githubusercontent answered from a stale cache.
        if (lastGithubSeen && isNewerVersion(lastGithubSeen, latestVersion)) {
            latestVersion = lastGithubSeen;
            source = 'watcher';
        }

        if (release && isNewerVersion(release.version, latestVersion)) {
            latestVersion = release.version;
            notes = release.notes || notes;
            source = 'apk';
        }

        return sendJson(res, 200, {
            currentVersion: local.version,
            latestVersion,
            notes,
            source,
            hasUpdate: isNewerVersion(latestVersion, local.version),
            appVersion: release ? release.version : null,
            appFileName: release ? release.file : null,
            appSize: release ? release.size : 0,
            sha256: release ? release.sha256 : '',
            desktopVersion,
            desktopSha256,
            appUrl: release ? '/api/app/download/' + encodeURIComponent(release.file) : null
        });
    }

    // Apply update (Admin only)
    if (req.method === 'POST' && pathname === '/api/update/apply') {
        const user = getAuthUser(req);
        if (!isOwnerUser(user)) {
            reportSecurityEvent(req, 'Unauthorized Update Attempt', `User: ${user ? user.email : 'anonymous'}`);
            return sendJson(res, 403, { error: 'Admin access required to update the system' });
        }

        try {
            await applyRemoteUpdate();
            sendJson(res, 200, { ok: true, message: 'Update installed! Reloading...' });
            setTimeout(() => process.exit(42), 500);
        } catch (err) {
            return sendJson(res, 500, { error: err.message });
        }
        return;
    }


    // ---- Invite codes (owner only) -----------------------------------------
    if (pathname === '/api/invites' && req.method === 'GET') {
        const user = getAuthUser(req);
        if (!isOwnerUser(user)) return sendJson(res, 403, { error: 'Admin access required' });
        const base = requestBaseUrl(req);
        // joinUrl is the link the app hands out: it opens the join page with this code in it.
        const list = readInvites().map((invite) => ({
            ...invite,
            status: inviteStatus(invite),
            joinUrl: base ? `${base}/join/${encodeURIComponent(invite.code)}` : ''
        }));
        return sendJson(res, 200, { invites: list });
    }

    if (pathname === '/api/invites' && req.method === 'POST') {
        const user = getAuthUser(req);
        if (!isOwnerUser(user)) return sendJson(res, 403, { error: 'Admin access required' });
        try {
            const body = await readBody(req);
            // A code opens one existing account, so it is made against that account.
            const data = db.readDb();
            const wanted = String(body.username || body.email || '').trim().toLowerCase();
            const account = (data.users || []).find((u) => String(u.username || '').trim().toLowerCase() === wanted
                || String(u.email || '').trim().toLowerCase() === wanted);
            if (!account) return sendJson(res, 400, { error: 'اختار الحساب اللي الكود بيفتحه.' });
            const entry = createInvite({
                note: body.note,
                createdBy: user.email,
                role: body.role,
                username: account.username,
                email: account.email,
                userId: account.id
            });
            if (!entry) return sendJson(res, 500, { error: 'Could not save the invite' });
            logEvent('invite-created', user.id, entry.code);
            return sendJson(res, 201, { invite: entry });
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    if (pathname === '/api/invites/revoke' && req.method === 'POST') {
        const user = getAuthUser(req);
        if (!isOwnerUser(user)) return sendJson(res, 403, { error: 'Admin access required' });
        try {
            const body = await readBody(req);
            const result = revokeInvite(body.code);
            if (!result.ok && result.reason === 'missing') return sendJson(res, 404, { error: 'No such invite' });
            if (!result.ok && result.reason === 'used') return sendJson(res, 409, { error: 'This invite was already used' });
            if (!result.ok) return sendJson(res, 500, { error: 'Could not save the invite' });
            logEvent('invite-revoked', user.id, result.invite.code);
            return sendJson(res, 200, { invite: result.invite });
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    // ---- Join page: the link he hands to someone he invited -----------------
    // /join/CODE opens one page: the app name, the invite code and a download button for the
    // APK on this phone. It is the only thing a stranger with the link can open, it says
    // nothing about the server, and it stops answering once the code is used or revoked.
    const joinMatch = pathname.match(/^\/join\/([A-Za-z0-9-]{3,32})\/?$/);
    if (req.method === 'GET' && joinMatch) {
        const code = normalizeInviteCode(joinMatch[1]);
        const invite = findInvite(readInvites(), code);
        const usable = inviteUsable(invite);
        const app = findLocalApk();
        const hoursLeft = usable && invite && invite.expiresAt
            ? Math.max(1, Math.round((Date.parse(invite.expiresAt) - Date.now()) / 3600000))
            : 0;
        return sendHtml(res, usable ? 200 : 410, joinPageHtml({
            code,
            usable,
            hoursLeft,
            used: Boolean(invite && invite.usedBy),
            downloadUrl: usable && app ? `/join/${encodeURIComponent(code)}/apk` : '',
            apkVersion: app ? app.version : ''
        }));
    }

    // The APK behind that button. The live invite code is what unlocks it, so the link stops
    // downloading the app the moment he revokes the invite.
    const joinApkMatch = pathname.match(/^\/join\/([A-Za-z0-9-]{3,32})\/apk$/);
    if (req.method === 'GET' && joinApkMatch) {
        const code = normalizeInviteCode(joinApkMatch[1]);
        if (!inviteUsable(findInvite(readInvites(), code))) {
            return sendJson(res, 403, { error: 'كود الإنفيت ده مش شغال خلاص. كلّم صاحب السيرفر يجيبلك واحد جديد.' });
        }
        const release = findLocalApk();
        if (!release) return sendJson(res, 404, { error: 'مفيش نسخة من التطبيق على السيرفر دلوقتي.' });
        fs.stat(release.path, (statErr, stat) => {
            if (statErr || !stat.isFile()) {
                return sendJson(res, 404, { error: 'ملف التطبيق مش موجود.' });
            }
            res.writeHead(200, {
                'Content-Type': 'application/vnd.android.package-archive',
                'Content-Length': stat.size,
                'Content-Disposition': `attachment; filename="${release.file}"`,
                'Cache-Control': 'no-store'
            });
            const stream = fs.createReadStream(release.path);
            stream.on('error', () => {
                try { res.destroy(); } catch {}
            });
            stream.pipe(res);
        });
        return;
    }

    // Sign Up (controlled by ALLOW_SIGNUP in Secert/.env)
    // ---- Laptop access: the laptop waits, the phone decides ----
    if (req.method === 'POST' && pathname === '/api/device/register') {
        try {
            const body = await readBody(req);
            const deviceId = String(body.deviceId || '').trim().slice(0, 80);
            const deviceName = String(body.deviceName || 'Laptop').trim().slice(0, 80);
            // Who is asking: the laptop sends its own name, the Windows user on it and the
            // address it reached the server from, so the phone can say which machine it is.
            const deviceHost = String(body.host || '').trim().slice(0, 80);
            const deviceUser = String(body.deviceUser || '').trim().slice(0, 80);
            const deviceIp = String(body.ip || '').trim().slice(0, 60)
                || String((req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, '');
            if (!deviceId) return sendJson(res, 400, { error: 'deviceId مطلوب' });

            const data = db.readDb();
            if (!Array.isArray(data.devices)) data.devices = [];
            if (!Array.isArray(data.blockedDevices)) data.blockedDevices = [];
            if (data.blockedDevices.includes(deviceId)) {
                return sendJson(res, 403, { error: 'الجهاز ده مرفوض ومش هيدخل تاني.', blocked: true });
            }

            let device = data.devices.find((d) => d.deviceId === deviceId);
            if (device && device.status === 'approved') return sendJson(res, 200, { status: 'approved' });
            if (!device) {
                device = {
                    deviceId,
                    name: deviceName,
                    host: deviceHost,
                    user: deviceUser,
                    ip: deviceIp,
                    status: 'pending',
                    createdAt: new Date().toISOString()
                };
                data.devices.push(device);
                saveAndSync(data);
            } else {
                device.name = deviceName || device.name;
                if (deviceHost) device.host = deviceHost;
                if (deviceUser) device.user = deviceUser;
                if (deviceIp) device.ip = deviceIp;
                saveAndSync(data);
            }
            // The push he asked for: the phone hears about the laptop right away, in his own
            // words, and the card in the app is where the one tap happens.
            try {
                const who = [deviceName, deviceHost, deviceUser, deviceIp].filter(Boolean).join(' · ');
                await sendTelegramMessage(
                    'فيه حد عايز يدخل على Memora Control\n' + who + '\nافتح ميمورا على الموبايل ودوس «ادخل».'
                );
            } catch (err) {
                console.log('[Device] Telegram notice failed:', err.message);
            }
            return sendJson(res, 200, { status: 'pending', deviceId });
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    if (req.method === 'GET' && pathname === '/api/device/await') {
        const deviceId = String(url.searchParams.get('deviceId') || '').trim();
        const data = db.readDb();
        if (!Array.isArray(data.blockedDevices)) data.blockedDevices = [];
        if (data.blockedDevices.includes(deviceId)) return sendJson(res, 403, { status: 'denied', blocked: true });
        const device = (Array.isArray(data.devices) ? data.devices : []).find((d) => d.deviceId === deviceId);
        if (!device) return sendJson(res, 200, { status: 'unknown' });
        if (device.status !== 'approved') return sendJson(res, 200, { status: device.status || 'pending' });
        // The laptop collects its own token once, then keeps it.
        if (device.token && !device.tokenClaimed) {
            device.tokenClaimed = true;
            saveAndSync(data);
            return sendJson(res, 200, { status: 'approved', token: device.token, user: { email: device.email || '', username: device.name, role: 'admin' } });
        }
        if (device.token) return sendJson(res, 200, { status: 'approved', claimed: true });
        return sendJson(res, 200, { status: 'approved' });
    }

    // ---- Pairing code: the way in when the phone app shows nothing ----------------
    // The laptop asks, the bot sends him four digits, he types them on the laptop. The code
    // alone opens nothing: it only works together with the device that asked for it, it dies
    // after five minutes, it works once, and it is never shown on the laptop.
    if (req.method === 'POST' && pathname === '/api/device/pair/request') {
        try {
            const body = await readBody(req);
            const deviceId = String(body.deviceId || '').trim().slice(0, 80);
            if (!deviceId) return sendJson(res, 400, { error: 'deviceId مطلوب' });
            const data = db.readDb();
            if (!Array.isArray(data.blockedDevices)) data.blockedDevices = [];
            if (data.blockedDevices.includes(deviceId)) {
                return sendJson(res, 403, { error: 'الجهاز ده مرفوض، مش هيدخل.', blocked: true });
            }
            if (!Array.isArray(data.devices)) data.devices = [];
            let device = data.devices.find((d) => d.deviceId === deviceId);
            if (device && device.status === 'approved') return sendJson(res, 200, { ok: true, already: true });
            if (!device) {
                device = {
                    deviceId,
                    name: String(body.deviceName || 'لابتوب').slice(0, 80),
                    host: String(body.host || '').slice(0, 80),
                    user: String(body.deviceUser || '').slice(0, 80),
                    ip: String(body.ip || '').slice(0, 60),
                    status: 'pending',
                    createdAt: new Date().toISOString()
                };
                data.devices.push(device);
            }
            if (!Array.isArray(data.pairCodes)) data.pairCodes = [];
            const now = Date.now();
            // One code a minute, five an hour: a four digit code must never be guessable by
            // asking again and again.
            if (data.pairCodes.some((c) => c.deviceId === deviceId && now - c.createdMs < 60000)) {
                return sendJson(res, 429, { error: 'بعتنالك كود دلوقتي. استنى دقيقة قبل ما تطلب تاني.' });
            }
            const hourAgo = now - 3600000;
            if (data.pairCodes.filter((c) => c.deviceId === deviceId && c.createdMs > hourAgo).length >= 5) {
                return sendJson(res, 429, { error: 'طلبت كود كتير في آخر ساعة. استنى شوية وجرّب تاني.' });
            }
            const code = String(Math.floor(1000 + Math.random() * 9000));
            const token = Math.random().toString(36).slice(2, 10);
            data.pairCodes.push({ code, deviceId, token, createdMs: now, expiresMs: now + 5 * 60 * 1000, usedMs: 0 });
            data.pairCodes = data.pairCodes.filter((c) => c.createdMs > hourAgo);
            saveAndSync(data);
            let sent = null;
            try {
                // The code itself is not in this message: one tap on the button is what hands it
                // over, so he never has to hunt for it in the chat.
                sent = await sendTelegramMessage(
                    'فيه لابتوب بيطلب يدخل Memora Control' +
                    (device.name ? '\n' + device.name : '') +
                    '\nدوس الزرار وهبعتلك الكود اللي تكتبه في شاشة الانتظار.',
                    undefined,
                    { reply_markup: { inline_keyboard: [[{ text: 'هات كود الدخول', callback_data: 'paircode:' + token }]] } }
                );
            } catch (err) {
                sent = null;
            }
            // If the button message is refused, the code still has to reach him: send it plainly.
            let fallback = false;
            if (!sent) {
                try {
                    sent = await sendTelegramMessage(
                        'فيه لابتوب بيطلب يدخل Memora Control' +
                        (device.name ? '\n' + device.name : '') +
                        '\nكود الدخول: ' + code + '\nصالح ٥ دقايق ومرة واحدة. اكتبه في شاشة الانتظار.'
                    );
                    fallback = Boolean(sent);
                } catch (err) {
                    sent = null;
                }
            }
            if (!sent) {
                const again = db.readDb();
                again.pairCodes = (again.pairCodes || []).filter((c) => !(c.deviceId === deviceId && c.code === code));
                saveAndSync(again);
                const why = (getLastSend() || {}).error || '';
                return sendJson(res, 503, {
                    error: 'مش قادر أبعت الكود على تيليجرام' + (why ? ': ' + why : '. وصّل البوت من الإعدادات وجرّب تاني.')
                });
            }
            logEvent('pair-code-issue', null, deviceId);
            const delivered = getLastSend() || {};
            return sendJson(res, 200, {
                ok: true,
                sent: true,
                fallback,
                chat: String(delivered.chat || ''),
                messageId: Number(delivered.messageId || 0)
            });
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    // Tapping the bot's button asks here: a live code is handed back as it is, and an expired
    // one is replaced with a fresh code for the same laptop.
    setPairCodeProvider(async (token) => {
        const wanted = String(token || '').trim();
        const data = db.readDb();
        const list = Array.isArray(data.pairCodes) ? data.pairCodes : [];
        const now = Date.now();
        // No token means he typed the phrase: hand over the newest code that still works, and
        // if there is none, make one for the laptop that is still waiting to be let in.
        if (!wanted) {
            const live = list.filter((c) => !c.usedMs && c.expiresMs > now).sort((a, b) => b.createdMs - a.createdMs);
            if (live.length) return { ok: true, code: live[0].code };
            const waiting = (data.devices || [])
                .filter((d) => d.status === 'pending')
                .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
            if (!waiting) {
                return { ok: false, error: 'مفيش لابتوب طالب يدخل دلوقتي. على اللابتوب دوس «إنفيت» وأنا هبعتلك الزرار.' };
            }
            const freshCode = String(Math.floor(1000 + Math.random() * 9000));
            data.pairCodes = list.filter((c) => c.createdMs > now - 3600000);
            data.pairCodes.push({
                code: freshCode,
                deviceId: waiting.deviceId,
                token: Math.random().toString(36).slice(2, 10),
                createdMs: now,
                expiresMs: now + 5 * 60 * 1000,
                usedMs: 0
            });
            saveAndSync(data);
            logEvent('pair-code-issue', null, waiting.deviceId);
            return { ok: true, code: freshCode };
        }
        const entry = list.find((c) => c.token === wanted);
        if (!entry) return { ok: false, error: 'الطلب ده مش موجود. اعمل «إنفيت» تاني من اللابتوب.' };
        if (!entry.usedMs && entry.expiresMs > now) return { ok: true, code: entry.code };
        const code = String(Math.floor(1000 + Math.random() * 9000));
        const fresh = { code, deviceId: entry.deviceId, token: entry.token, createdMs: now, expiresMs: now + 5 * 60 * 1000, usedMs: 0 };
        data.pairCodes = list.filter((c) => c.token !== wanted);
        data.pairCodes.push(fresh);
        data.pairCodes = data.pairCodes.filter((c) => c.createdMs > now - 3600000);
        saveAndSync(data);
        logEvent('pair-code-issue', null, entry.deviceId);
        return { ok: true, code };
    });

    if (req.method === 'POST' && pathname === '/api/device/pair/claim') {
        try {
            const body = await readBody(req);
            const deviceId = String(body.deviceId || '').trim().slice(0, 80);
            const code = String(body.code || '').replace(/[^0-9]/g, '').slice(0, 8);
            if (!deviceId || !code) return sendJson(res, 400, { error: 'اكتب الكود اللي وصلك على تيليجرام.' });
            const data = db.readDb();
            if (!Array.isArray(data.pairTries)) data.pairTries = [];
            const now = Date.now();
            const recentTries = data.pairTries.filter((t) => t.deviceId === deviceId && now - t.ms < 5 * 60000);
            if (recentTries.length >= 10) {
                return sendJson(res, 429, { error: 'جرّبت كتير. استنى ٥ دقايق واطلب كود جديد.' });
            }
            data.pairTries.push({ deviceId, ms: now });
            data.pairTries = data.pairTries.filter((t) => now - t.ms < 3600000);
            const list = Array.isArray(data.pairCodes) ? data.pairCodes : [];
            const entry = list.find((c) => c.code === code && c.deviceId === deviceId);
            if (!entry) {
                saveAndSync(data);
                return sendJson(res, 403, { error: 'الكود مش صح.' });
            }
            if (entry.usedMs) {
                saveAndSync(data);
                return sendJson(res, 403, { error: 'الكود ده اتستخدم خلاص. اطلب كود جديد.' });
            }
            if (entry.expiresMs < now) {
                saveAndSync(data);
                return sendJson(res, 403, { error: 'الكود خلص. اطلب كود جديد.' });
            }
            const device = (data.devices || []).find((d) => d.deviceId === deviceId);
            if (!device) {
                saveAndSync(data);
                return sendJson(res, 404, { error: 'الجهاز مش موجود. اطلب كود جديد.' });
            }
            entry.usedMs = now;
            const token = crypto.randomBytes(24).toString('hex');
            device.status = 'approved';
            device.email = getOwnerEmail() || '';
            device.approvedAt = new Date().toISOString();
            device.token = token;
            device.tokenClaimed = false;
            data.sessions.push({ token, userId: null, deviceId, createdAt: new Date().toISOString(), ...sessionMeta(req) });
            saveAndSync(data);
            logEvent('pair-code-use', null, deviceId);
            return sendJson(res, 200, { ok: true });
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    // Log in with an invite code. The code is the whole credential: the account behind it
    // was made in the bot, and this is how that account gets in. No name, no password, and
    // nothing is created here.
    if (req.method === 'POST' && pathname === '/api/auth/invite') {
        const inviteIp = getClientIp(req);
        try {
            // A burst of guesses is refused before a code is even looked at. Logged, because
            // a burst here is somebody fishing rather than a person mistyping.
            const limitHit = inviteLimitReached(inviteIp, Date.now());
            if (limitHit) {
                console.warn(`[Invite] ${limitHit} limit hit by ${inviteIp}`);
                logEvent('invite-login-throttled', null, `${limitHit} ${inviteIp}`);
                return sendJson(res, 429, { error: INVITE_THROTTLED_MESSAGE });
            }
            noteInviteAttempt(inviteIp, Date.now());

            const body = await readBody(req);
            const code = normalizeInviteCode(body.code);
            if (!code) return sendJson(res, 400, { error: 'اكتب كود الإنفيت.' });

            const invite = findInvite(readInvites(), code);
            const status = inviteStatus(invite);
            // Unknown, used, revoked and expired are one answer to the caller: a wrong guess
            // must look exactly like a real code that is spent, or the reply tells whoever is
            // guessing that they found one. Only the log says which it was.
            if (status !== 'live') {
                logEvent('invite-login-failed', null, `${status} ${inviteIp} ${code}`);
                return sendJson(res, 404, { error: INVITE_REJECTED_MESSAGE });
            }

            const data = db.readDb();
            const users = Array.isArray(data.users) ? data.users : [];
            const wantedName = String(invite.username || '').trim().toLowerCase();
            const user = users.find((u) => invite.userId !== null && invite.userId !== undefined && String(u.id) === String(invite.userId))
                || (wantedName ? users.find((u) => String(u.username || '').trim().toLowerCase() === wantedName) : null)
                || (invite.email ? users.find((u) => String(u.email || '').trim().toLowerCase() === String(invite.email).trim().toLowerCase()) : null);
            if (!user) {
                logEvent('invite-login-failed', null, `no-account ${inviteIp} ${invite.code}`);
                return sendJson(res, 404, { error: INVITE_REJECTED_MESSAGE });
            }
            if (user.blocked || user.banned) return sendJson(res, 403, { error: 'الحساب ده موقوف.' });

            const meta = sessionMeta(req);
            const spent = markInviteUsed(invite.code, {
                by: user.username || user.email || String(user.id),
                ip: meta.ip,
                device: meta.ua
            });
            // Two phones racing for one code: the first write wins, the other gets the same
            // flat answer as any dead code, so the race says nothing either.
            if (!spent.ok) {
                logEvent('invite-login-failed', null, `race-${spent.reason || 'write'} ${inviteIp} ${invite.code}`);
                return sendJson(res, 404, { error: INVITE_REJECTED_MESSAGE });
            }

            const token = crypto.randomBytes(24).toString('hex');
            data.sessions.push({ token, userId: user.id, createdAt: new Date().toISOString(), via: 'invite', ...meta });
            const deviceToken = ensureDeviceToken(user);
            bindAddressToUser(data, user, clientIp);
            saveAndSync(data);
            logEvent('invite-login', user.id, `${invite.code} ${meta.ip}`);

            // He hears about it in Telegram: who got in, from where, and when.
            sendTelegramMessage(
                `دخل بالإنفيت ${invite.code}\nالحساب: ${user.username || user.email}${spent.invite.role === 'admin' ? ' (أدمن)' : ''}\nمن: ${meta.ip || 'مش معروف'}${meta.ua ? '\n' + meta.ua.slice(0, 60) : ''}`,
                undefined
            ).catch(() => {});

            return sendJson(res, 200, { token, user: publicUser(user), deviceToken });
        } catch (err) {
            // Nothing internal goes back to the caller: a stack or a file path in the reply is
            // a map of the server. The detail is kept where only the owner can read it.
            console.error('[Invite]', err && err.message);
            logEvent('invite-login-error', null, `${inviteIp} ${(err && err.message) || err}`);
            return sendJson(res, 500, { error: 'حصلت مشكلة في السيرفر. جرّب تاني بعد شوية.' });
        }
    }

    if (req.method === 'POST' && pathname === '/api/auth/signup') {
        try {
            const body = await readBody(req);
            const username = String(body.username || '').trim();
            const email = String(body.email || '').trim().toLowerCase();
            const phone = normalizePhone(body.phone || '');
            const password = String(body.password || '');

            // Invites are not part of sign up any more: a code signs an account in, it does
            // not make one. Signing up is only for a server that allows public accounts.
            if (process.env.ALLOW_SIGNUP !== 'true') {
                return sendJson(res, 403, { error: 'Public sign up is disabled by Admin' });
            }

            if (!username || !email || password.length < 10) {
                return sendJson(res, 400, { error: 'Valid username, email, and password (min 10 chars) required' });
            }

            const data = db.readDb();
            const bannedList = Array.isArray(data.bannedEmails) ? data.bannedEmails.map((e) => String(e || '').trim().toLowerCase()) : [];
            if (bannedList.includes(String(email || '').trim().toLowerCase())) {
                return sendJson(res, 403, { error: 'الإيميل ده متبند ومش هيعرف يعمل حساب تاني.' });
            }
            if (data.users.some((u) => u.email === email)) {
                return sendJson(res, 409, { error: 'This email is already registered' });
            }
            if (data.users.some((u) => u.username && u.username.toLowerCase() === username.toLowerCase())) {
                return sendJson(res, 409, { error: 'This username is already taken' });
            }

            const newUser = {
                id: Date.now(),
                username,
                email,
                phone,
                role: 'user',
                passwordHash: hashPassword(password),
                createdAt: new Date().toISOString()
            };
            data.users.push(newUser);
            logEvent('signup', newUser.id, newUser.email);
            const token = crypto.randomBytes(24).toString('hex');
            data.sessions.push({ token, userId: newUser.id, createdAt: new Date().toISOString(), ...sessionMeta(req) });
            bindAddressToUser(data, newUser, clientIp);
            const deviceToken = ensureDeviceToken(newUser);
            saveAndSync(data);

            return sendJson(res, 201, { token, user: publicUser(newUser), deviceToken });
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    // Log In (email or username + password)
    // The app opens with no token: if this address belongs to an account, sign it straight in.
    if (req.method === 'POST' && pathname === '/api/auth/auto') {
        try {
            const data = db.readDb();
            const user = findUserBoundToAddress(data, clientIp);
            if (!user) {
                return sendJson(res, 401, { error: 'No account is bound to this address', bound: false });
            }

            // His phone is the only client that reaches this server over loopback. Anything
            // coming over the Wi-Fi or Tailscale has to hold the device token from its own
            // sign-in, or a live session for this account.
            if (!isLoopbackIp(clientIp)) {
                let body = {};
                try { body = await readBody(req); } catch { body = {}; }
                if (!deviceProofOk(req, body, data, user)) {
                    return sendJson(res, 401, {
                        error: 'This device has not signed in on this account yet',
                        bound: true,
                        needsSignIn: true
                    });
                }
            }

            const now = Date.now();
            data.sessions = (data.sessions || []).filter((s) => {
                const created = Date.parse(s.createdAt || '');
                return Number.isFinite(created) && now - created <= SESSION_MAX_AGE_MS;
            });

            const token = crypto.randomBytes(24).toString('hex');
            data.sessions.push({ token, userId: user.id, createdAt: new Date().toISOString(), via: 'ip', ...sessionMeta(req) });
            const deviceToken = ensureDeviceToken(user);
            db.writeDb(data);
            logEvent('login', user.id, `auto:${clientIp}`);

            return sendJson(res, 200, { token, user: publicUser(user), deviceToken, bound: true, ip: clientIp });
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    if (req.method === 'POST' && pathname === '/api/auth/login') {
        try {
            const body = await readBody(req);
            const identifier = String(body.identifier || '').trim().toLowerCase();
            const password = String(body.password || '');

            if (!identifier || !password) {
                return sendJson(res, 400, { error: 'Please enter your email/username and password' });
            }

            const data = db.readDb();
            const user = data.users.find(
                (u) =>
                    u.email === identifier ||
                    (u.username && u.username.toLowerCase() === identifier)
            );

            if (!user || !verifyPassword(password, user.passwordHash)) {
                const now = Date.now();
                const rec = failedLoginTracker.get(clientIp) || { count: 0, firstAt: now };
                if (now - rec.firstAt > 10 * 60 * 1000) {
                    rec.count = 0;
                    rec.firstAt = now;
                }
                rec.count += 1;
                failedLoginTracker.set(clientIp, rec);
                if (rec.count >= 3) {
                    reportSecurityEvent(req, 'Brute-Force Login', `${rec.count} failed logins for "${identifier}"`, { blockMinutes: 10 });
                    return sendJson(res, 429, {
                        error: 'Too many failed login attempts (3+). Telegram alert sent! Logging out & restarting...',
                        forceLogout: true
                    });
                }
                return sendJson(res, 401, { error: 'Invalid email/username or password' });
            }
            failedLoginTracker.delete(clientIp);

            // A blocked account is refused here, after the password proved it is really him, so
            // the answer does not tell a stranger which accounts exist.
            if (user.blocked) {
                logEvent(user.banned ? 'login-banned' : 'login-blocked', user.id, identifier);
                return sendJson(res, 403, {
                    error: user.banned
                        ? 'الحساب ده متبند. كلّم مالك السيرفر لو ده غلط.'
                        : 'الحساب ده محظور. كلّم مالك السيرفر لو ده غلط.'
                });
            }

            // The code used to go out on WhatsApp. With WhatsApp gone it goes to the Telegram
            // chat linked to the account, and when no bot is set up the password alone is
            // enough: a code that cannot be delivered would lock him out of his own app.
            if (process.env.REQUIRE_OTP === 'true' && user.phone && process.env.TELEGRAM_BOT_TOKEN && user.tgChatId) {
                const code = String(crypto.randomInt(100000, 999999));
                data.otps = data.otps.filter((o) => o.phone !== user.phone);
                data.otps.push({ phone: user.phone, userId: user.id, code, expiresAt: Date.now() + 5 * 60 * 1000 });
                db.writeDb(data);

                await sendTelegramMessage(
                    `كود الدخول لميمورا: ${code}\nصالح ٥ دقايق.`,
                    String(user.tgChatId)
                ).catch(() => {});

                return sendJson(res, 200, { requiresOtp: true, phone: user.phone });
            }

            const token = crypto.randomBytes(24).toString('hex');
            data.sessions.push({ token, userId: user.id, createdAt: new Date().toISOString(), ...sessionMeta(req) });
            bindAddressToUser(data, user, clientIp);
            const deviceToken = ensureDeviceToken(user);
            logEvent('login', user.id, identifier);
            saveAndSync(data);

            return sendJson(res, 200, { token, user: publicUser(user), deviceToken });
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    // Verify 6-digit OTP
    if (req.method === 'POST' && pathname === '/api/auth/verify-otp') {
        try {
            const body = await readBody(req);
            const phone = normalizePhone(body.phone || '');
            const code = String(body.code || '').trim();

            const data = db.readDb();
            const otpEntry = data.otps.find((o) => o.phone === phone);

            if (!otpEntry || otpEntry.expiresAt < Date.now()) {
                return sendJson(res, 400, { error: 'Verification code expired or not found' });
            }

            const tries = otpAttempts.get(phone) || 0;
            if (tries >= 5) {
                data.otps = data.otps.filter((o) => o.phone !== phone);
                db.writeDb(data);
                otpAttempts.delete(phone);
                reportSecurityEvent(req, 'OTP Brute-Force', `5 failed OTP attempts for phone ${phone}`, { blockMinutes: 10 });
                return sendJson(res, 429, {
                    error: 'Too many wrong OTP attempts! Telegram alert sent. Logging out...',
                    forceLogout: true
                });
            }

            if (otpEntry.code !== code) {
                otpAttempts.set(phone, tries + 1);
                reportSecurityEvent(req, 'Invalid OTP Attempt', `Wrong OTP submitted for phone ${phone}`);
                return sendJson(res, 401, { error: 'Incorrect verification code' });
            }

            const user = data.users.find((u) => u.id === otpEntry.userId);
            if (!user) return sendJson(res, 404, { error: 'User not found' });

            data.otps = data.otps.filter((o) => o.phone !== phone);
            otpAttempts.delete(phone);
            const token = crypto.randomBytes(24).toString('hex');
            data.sessions.push({ token, userId: user.id, createdAt: new Date().toISOString(), ...sessionMeta(req) });
            bindAddressToUser(data, user, clientIp);
            const deviceToken = ensureDeviceToken(user);
            saveAndSync(data);

            return sendJson(res, 200, { token, user: publicUser(user), deviceToken });
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    if (req.method === 'GET' && pathname === '/api/auth/me') {
        const user = getAuthUser(req);
        if (!user) return sendJson(res, 401, { error: 'Unauthorized' });
        ensureBoundAddress(user.id, clientIp);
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

    // Admin Control Panel routes
    if (pathname.startsWith('/api/admin')) {
        const user = getAuthUser(req);
        if (!isAdminUser(user)) {
            reportSecurityEvent(req, 'Unauthorized Admin Probe', `Blocked access to ${pathname} by ${user ? user.email : 'anonymous'}`);
            return sendJson(res, 403, { error: 'Admin access required' });
        }
        // An invited admin runs the panel for accounts, tasks and devices. These change the
        // server itself or who can get into it, so they stay with the owner.
        const OWNER_ONLY_ADMIN_PATHS = [
            '/api/admin/settings',
            '/api/admin/users',
            '/api/admin/restart',
            '/api/admin/export-db',
            '/api/admin/control-chat',
            '/api/admin/telegram-test',
            '/api/admin/sync-now'
        ];
        const ownerOnlyPath = OWNER_ONLY_ADMIN_PATHS.includes(pathname) || /^\/api\/admin\/users\/\d+$/.test(pathname);
        if (ownerOnlyPath && !isOwnerUser(user)) {
            return sendJson(res, 403, { error: 'ده للمالك بس.' });
        }
        const refusedDevice = blockedDeviceCaller(req, db.readDb());
        if (refusedDevice) {
            logEvent('admin-from-blocked-device', user.id, `${refusedDevice} ${pathname}`);
            return sendJson(res, 403, { error: 'الجهاز ده مرفوض، فمش هيقدر يفتح لوحة التحكم.' });
        }

        // ---- Blocked addresses, driven from the laptop control panel -----------
        if (req.method === 'GET' && pathname === '/api/admin/blocked') {
            return sendJson(res, 200, { blocked: listBlockedIps() });
        }

        if (req.method === 'POST' && pathname === '/api/admin/block') {
            try {
                const body = await readBody(req);
                const ip = String(body.ip || '').trim();
                if (!ip) return sendJson(res, 400, { error: 'ip is required' });
                const minutes = Number(body.minutes) || 0;
                const entry = blockIp(ip, { minutes, reason: 'Blocked from the control panel', source: 'admin', permanent: minutes <= 0 });
                if (!entry) return sendJson(res, 400, { error: 'That address cannot be blocked' });
                logEvent('block', user.id, ip);
                return sendJson(res, 200, { ok: true, entry });
            } catch (err) {
                return sendJson(res, 400, { error: err.message });
            }
        }

        if (req.method === 'POST' && pathname === '/api/admin/unblock') {
            try {
                const body = await readBody(req);
                const all = Boolean(body.all);
                const ip = String(body.ip || '').trim();
                if (!all && !ip) return sendJson(res, 400, { error: 'ip or all is required' });
                loadBlockedIps(false);
                if (all) { blockedIps.clear(); } else { blockedIps.delete(ip); }
                saveBlockedIps();
                logEvent('unblock', user.id, all ? 'all' : ip);
                return sendJson(res, 200, { ok: true, blocked: listBlockedIps() });
            } catch (err) {
                return sendJson(res, 400, { error: err.message });
            }
        }

        if (req.method === 'GET' && pathname === '/api/admin/overview') {
            const data = db.readDb();
            return sendJson(res, 200, {
                users: data.users.map(publicUser),
                tasks: data.tasks,
                telegramEnabled: Boolean(process.env.TELEGRAM_BOT_TOKEN),
                version: getLocalVersion(),
                settings: {
                    PORT: Number(process.env.PORT) || 3000,
                    BACKUP_URL: getBackupUrl(),
                    ALLOW_SIGNUP: process.env.ALLOW_SIGNUP === 'true',
                    UPDATE_CHANNEL: UPDATE_CHANNEL,
                    REQUIRE_OTP: process.env.REQUIRE_OTP === 'true',
                    TELEGRAM_BOT_TOKEN_SET: Boolean(process.env.TELEGRAM_BOT_TOKEN)
                }
            });
        }

        if (req.method === 'POST' && pathname === '/api/admin/settings') {
            try {
                const body = await readBody(req);
                const allowed = {};
                if (body.PORT !== undefined) allowed.PORT = Number(body.PORT) || 3000;
                if (body.BACKUP_URL !== undefined) allowed.BACKUP_URL = String(body.BACKUP_URL).trim().replace(/\/+$/, '');
                if (body.ALLOW_SIGNUP !== undefined) allowed.ALLOW_SIGNUP = Boolean(body.ALLOW_SIGNUP);
                if (body.REQUIRE_OTP !== undefined) allowed.REQUIRE_OTP = Boolean(body.REQUIRE_OTP);
                if (body.TELEGRAM_BOT_TOKEN) allowed.TELEGRAM_BOT_TOKEN = String(body.TELEGRAM_BOT_TOKEN).trim();

                updateEnv(allowed);
                logEvent('settings', user.id, Object.keys(allowed).join(','));
                return sendJson(res, 200, { ok: true, message: 'Settings saved to Secert/.env' });
            } catch (err) {
                return sendJson(res, 400, { error: err.message });
            }
        }

        if (req.method === 'POST' && pathname === '/api/admin/users') {
            try {
                const body = await readBody(req);
                const username = String(body.username || '').trim();
                const email = String(body.email || '').trim().toLowerCase();
                const phone = normalizePhone(body.phone || '');
                const password = String(body.password || '');
                const role = 'user';

                if (!username || !email || password.length < 10) {
                    return sendJson(res, 400, { error: 'Username, email, and password (min 10 chars) required' });
                }

                const data = db.readDb();
                if (data.users.some((u) => u.email === email)) {
                    return sendJson(res, 409, { error: 'Email already exists' });
                }

                const created = {
                    id: Date.now(),
                    username,
                    email,
                    phone,
                    role,
                    passwordHash: hashPassword(password),
                    createdAt: new Date().toISOString()
                };
                data.users.push(created);
                saveAndSync(data);
                return sendJson(res, 201, { user: publicUser(created) });
            } catch (err) {
                return sendJson(res, 400, { error: err.message });
            }
        }

        const userMatch = pathname.match(/^\/api\/admin\/users\/(\d+)$/);
        if (userMatch && req.method === 'PATCH') {
            const targetId = Number(userMatch[1]);
            const body = await readBody(req);
            const data = db.readDb();
            const target = data.users.find((u) => u.id === targetId);
            if (!target) return sendJson(res, 404, { error: 'User not found' });
            if (isOwnerEmail(target.email) && body.role && body.role !== 'admin') {
                return sendJson(res, 400, { error: 'The owner account cannot be demoted.' });
            }
            if (body.role === 'admin' && !isOwnerEmail(target.email)) {
                return sendJson(res, 400, { error: 'Only the owner is admin on this server.' });
            }
            if (body.role === 'admin' || body.role === 'user') target.role = body.role;
            if (body.password && String(body.password).length >= 4) {
                target.passwordHash = hashPassword(String(body.password));
            }
            saveAndSync(data);
            return sendJson(res, 200, { user: publicUser(target) });
        }

        if (userMatch && req.method === 'DELETE') {
            const targetId = Number(userMatch[1]);
            const ownerCheck = db.readDb().users.find((u) => u.id === targetId);
            if (ownerCheck && isOwnerEmail(ownerCheck.email)) {
                return sendJson(res, 400, { error: 'The owner account cannot be deleted.' });
            }
            if (targetId === user.id) {
                return sendJson(res, 400, { error: 'Cannot delete your own admin account' });
            }
            const data = db.readDb();
            data.users = data.users.filter((u) => u.id !== targetId);
            data.sessions = data.sessions.filter((s) => s.userId !== targetId);
            data.tasks = data.tasks.filter((t) => t.userId !== targetId);
            saveAndSync(data);
            return sendJson(res, 200, { ok: true });
        }

        const adminTaskMatch = pathname.match(/^\/api\/admin\/tasks\/(\d+)$/);
        if (adminTaskMatch && req.method === 'DELETE') {
            const taskId = Number(adminTaskMatch[1]);
            const data = db.readDb();
            data.tasks = data.tasks.filter((t) => t.id !== taskId);
            saveAndSync(data);
            return sendJson(res, 200, { ok: true });
        }

        if (req.method === "POST" && pathname === "/api/admin/tasks/broadcast") {
            const b = await readBody(req), t = String(b.title || "").trim();
            if (!t) return sendJson(res, 400, { error: "Task title is required" });
            const ms = b.dueAt ? Date.parse(b.dueAt) : NaN, dueAt = Number.isFinite(ms) ? new Date(ms).toISOString() : null;
            const d = db.readDb(), all = Array.isArray(d.users) ? d.users : [], us = all.filter((u) => u && u.id);
            if (!us.length) return sendJson(res, 400, { error: "There are no accounts yet" });
            us.forEach((u, i) => d.tasks.unshift({ id: Date.now() + i, userId: u.id, title: t, note: String(b.note || "").trim(), placeName: "", lat: null, lng: null, radius: 200, dueAt, reminded: false, done: false, notified: false, createdAt: new Date().toISOString(), fromAdmin: true }));
            saveAndSync(d);
            return sendJson(res, 200, { ok: true, created: us.length, accounts: all.length, skipped: all.length - us.length });
        }

        // The phone sees the laptops that are waiting, and decides.
        if (req.method === 'GET' && pathname === '/api/admin/devices') {
            const data = db.readDb();
            const devices = Array.isArray(data.devices) ? data.devices : [];
            const blocked = Array.isArray(data.blockedDevices) ? data.blockedDevices : [];
            return sendJson(res, 200, {
                ownerSet: Boolean(data.ownerCredential && data.ownerCredential.passwordHash),
                pending: devices.filter((d) => d.status !== 'approved').map((d) => ({
                    deviceId: d.deviceId,
                    name: d.name,
                    host: d.host || '',
                    user: d.user || '',
                    ip: d.ip || '',
                    createdAt: d.createdAt
                })),
                approved: devices.filter((d) => d.status === 'approved').map((d) => ({ deviceId: d.deviceId, name: d.name, email: d.email || '', approvedAt: d.approvedAt })),
                blocked
            });
        }

        if (req.method === 'POST' && pathname === '/api/admin/devices/approve') {
            try {
                const body = await readBody(req);
                const deviceId = String(body.deviceId || '').trim();
                const username = String(body.username || '').trim().toLowerCase();
                const password = String(body.password || '');
                if (!deviceId) return sendJson(res, 400, { error: 'deviceId مطلوب' });

                const data = db.readDb();
                if (!Array.isArray(data.devices)) data.devices = [];
                const device = data.devices.find((d) => d.deviceId === deviceId);
                if (!device) return sendJson(res, 404, { error: 'الجهاز مش موجود.' });

                // One tap on his own phone is enough: the caller is already signed in as the
                // owner on the phone, so nothing is typed on the laptop or on the phone.
                if (!username && !password && isOwnerUser(user)) {
                    const token = crypto.randomBytes(24).toString('hex');
                    device.status = 'approved';
                    device.email = user.email || '';
                    device.approvedAt = new Date().toISOString();
                    device.token = token;
                    device.tokenClaimed = false;
                    data.sessions.push({ token, userId: user.id, deviceId, createdAt: new Date().toISOString(), ...sessionMeta(req) });
                    saveAndSync(data);
                    logEvent('device-approve', user.id, deviceId);
                    return sendJson(res, 200, { ok: true });
                }

                if (!username || !password) return sendJson(res, 400, { error: 'اكتب اسم المستخدم والباسورد.' });

                // First approval sets the owner credential; every later one must match it.
                if (data.ownerCredential && data.ownerCredential.passwordHash) {
                    if (String(data.ownerCredential.username || '').toLowerCase() !== username) {
                        return sendJson(res, 403, { error: 'اسم المستخدم غلط.' });
                    }
                    if (!verifyPassword(password, data.ownerCredential.passwordHash)) {
                        return sendJson(res, 403, { error: 'الباسورد غلط.' });
                    }
                } else {
                    if (password.length < 10) return sendJson(res, 400, { error: 'الباسورد لازم ١٠ حروف على الأقل.' });
                    data.ownerCredential = { username, passwordHash: hashPassword(password), setAt: new Date().toISOString() };
                }

                const token = crypto.randomBytes(24).toString('hex');
                device.status = 'approved';
                device.email = username;
                device.approvedAt = new Date().toISOString();
                device.token = token;
                device.tokenClaimed = false;
                data.sessions.push({ token, userId: null, deviceId, createdAt: new Date().toISOString(), ...sessionMeta(req) });
                saveAndSync(data);
                logEvent('device-approve', null, deviceId);
                return sendJson(res, 200, { ok: true });
            } catch (err) {
                return sendJson(res, 400, { error: err.message });
            }
        }

        if (req.method === 'POST' && pathname === '/api/admin/devices/deny') {
            try {
                const body = await readBody(req);
                const deviceId = String(body.deviceId || '').trim();
                if (!deviceId) return sendJson(res, 400, { error: 'deviceId مطلوب' });
                const data = db.readDb();
                if (!Array.isArray(data.blockedDevices)) data.blockedDevices = [];
                if (!data.blockedDevices.includes(deviceId)) data.blockedDevices.push(deviceId);
                if (Array.isArray(data.devices)) data.devices = data.devices.filter((d) => d.deviceId !== deviceId);
                data.sessions = (data.sessions || []).filter((s) => s.deviceId !== deviceId);
                saveAndSync(data);
                logEvent('device-deny', null, deviceId);
                return sendJson(res, 200, { ok: true });
            } catch (err) {
                return sendJson(res, 400, { error: err.message });
            }
        }

        // A tap on «مش أنا» was meant to be final, but a mistap must not be a dead end:
        // the phone can take the device off the refused list and let it ask again.
        if (req.method === 'POST' && pathname === '/api/admin/devices/unblock') {
            try {
                const body = await readBody(req);
                const deviceId = String(body.deviceId || '').trim();
                if (!deviceId) return sendJson(res, 400, { error: 'deviceId مطلوب' });
                const data = db.readDb();
                if (!Array.isArray(data.blockedDevices)) data.blockedDevices = [];
                data.blockedDevices = data.blockedDevices.filter((d) => d !== deviceId);
                saveAndSync(data);
                logEvent('device-unblock', null, deviceId);
                return sendJson(res, 200, { ok: true });
            } catch (err) {
                return sendJson(res, 400, { error: err.message });
            }
        }

        // Every account on this server, and the owner's hand over it: block, ban, and the way
        // back. An admin account is listed and can be blocked like any other; only the owner's
        // own account is refused, because blocking it would lock him out of his own server.
        if (req.method === 'GET' && pathname === '/api/admin/accounts') {
            const data = db.readDb();
            const sessions = Array.isArray(data.sessions) ? data.sessions : [];
            const accounts = (data.users || []).map((u) => {
                const info = publicUser(u);
                info.sessions = sessions.filter((s) => String(s.userId) === String(u.id)).length;
                return info;
            });
            return sendJson(res, 200, { accounts });
        }

        if (req.method === 'POST' && pathname === '/api/admin/accounts/block') {
            try {
                const body = await readBody(req);
                const targetId = String(body.userId || '').trim();
                const mode = String(body.mode || 'block') === 'ban' ? 'ban' : 'block';
                if (!targetId) return sendJson(res, 400, { error: 'اختار الحساب الأول.' });
                const data = db.readDb();
                const target = (data.users || []).find((u) => String(u.id) === targetId);
                if (!target) return sendJson(res, 404, { error: 'الحساب ده مش موجود.' });
                if (isOwnerEmail(target.email)) return sendJson(res, 400, { error: 'حساب المالك مش بيتحظر من هنا.' });
                if (String(target.id) === String(user.id)) return sendJson(res, 400, { error: 'مش هتحظر نفسك.' });
                target.blocked = true;
                target.banned = mode === 'ban';
                target.blockedAt = new Date().toISOString();
                target.blockedBy = user.email;
                if (mode === 'ban') {
                    if (!Array.isArray(data.bannedEmails)) data.bannedEmails = [];
                    if (!data.bannedEmails.includes(target.email)) data.bannedEmails.push(target.email);
                }
                // Blocking ends the sessions it already had, or it would keep working.
                data.sessions = (data.sessions || []).filter((s) => String(s.userId) !== String(target.id));
                saveAndSync(data);
                logEvent(mode === 'ban' ? 'account-ban' : 'account-block', user.id, `${user.email} -> ${target.email}`);
                return sendJson(res, 200, { ok: true, account: publicUser(target) });
            } catch (err) {
                return sendJson(res, 400, { error: err.message });
            }
        }

        if (req.method === 'POST' && pathname === '/api/admin/accounts/unblock') {
            try {
                const body = await readBody(req);
                const targetId = String(body.userId || '').trim();
                if (!targetId) return sendJson(res, 400, { error: 'اختار الحساب الأول.' });
                const data = db.readDb();
                const target = (data.users || []).find((u) => String(u.id) === targetId);
                if (!target) return sendJson(res, 404, { error: 'الحساب ده مش موجود.' });
                target.blocked = false;
                target.banned = false;
                target.blockedAt = null;
                target.blockedBy = '';
                if (Array.isArray(data.bannedEmails)) data.bannedEmails = data.bannedEmails.filter((e) => e !== target.email);
                saveAndSync(data);
                logEvent('account-unblock', user.id, `${user.email} -> ${target.email}`);
                return sendJson(res, 200, { ok: true, account: publicUser(target) });
            } catch (err) {
                return sendJson(res, 400, { error: err.message });
            }
        }

        // Everything typed into the panel's assistant is mirrored to his Telegram, labelled.
        if (req.method === 'POST' && pathname === '/api/admin/control-chat') {
            try {
                const body = await readBody(req);
                const text = String(body.text || '').trim().slice(0, 2000);
                if (!text) return sendJson(res, 400, { error: 'اكتب رسالة الأول.' });
                let sent = false;
                try {
                    const res = await sendTelegramMessage(`💬 من Memora Control:\n${text}`);
                    sent = Boolean(res && res.ok);
                } catch (err) {
                    console.log('[Control chat] Telegram send failed:', err.message);
                }
                logEvent('control-chat', user.id, text.slice(0, 80));
                return sendJson(res, 200, { ok: true, sent, at: new Date().toISOString() });
            } catch (err) {
                return sendJson(res, 400, { error: err.message });
            }
        }

        if (req.method === 'POST' && pathname === '/api/admin/telegram-test') {
            const body = await readBody(req);
            const msg = String(body.message || 'Test alert from Memora Control Center').trim();
            const sent = await sendTelegramMessage(msg);
            return sendJson(res, 200, { ok: sent, message: sent ? 'Sent to Telegram!' : 'Set token and /start bot first' });
        }

        if (req.method === 'POST' && pathname === '/api/admin/sync-now') {
            const data = db.readDb();
            saveAndSync(data);
            return sendJson(res, 200, { ok: true, backupUrl: getBackupUrl() || 'Not configured' });
        }

        if (req.method === 'GET' && pathname === '/api/admin/export-db') {
            return sendJson(res, 200, db.readDb());
        }

        if (req.method === 'POST' && pathname === '/api/admin/restart') {
            sendJson(res, 200, { ok: true, message: 'Server restarting...' });
            setTimeout(() => process.exit(42), 400);
            return;
        }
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

                let dueAt = null;
                if (body.dueAt) {
                    const dueMs = Date.parse(body.dueAt);
                    if (Number.isFinite(dueMs)) dueAt = new Date(dueMs).toISOString();
                }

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
                    dueAt,
                    reminded: false,
                    done: false,
                    notified: false,
                    createdAt: new Date().toISOString()
                };

                data.tasks.unshift(newTask);
                logEvent('task', user.id, title);
                saveAndSync(data);

                const placeLabel = newTask.placeName ? `\nPlace: ${newTask.placeName}` : '';
                if (body.silent !== true) {
                    sendTelegramMessage(
                        `New Task Added\nUser: ${user.username}\nTask: ${newTask.title}${placeLabel}`
                    ).catch(() => {});
                }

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
                    if (typeof body.notified === 'boolean') {
                        const justArrived = body.notified === true && !task.notified;
                        task.notified = body.notified;
                        if (justArrived) {
                            const ru = (db.readDb().users || []).find((u) => u.id === task.userId);
                            if (ru && ru.tgChatId && String(ru.tgChatId) !== String(process.env.TELEGRAM_CHAT_ID || "")) sendTelegramMessage("وصلت قريب من: " + task.title + (task.placeName ? "\nPlace: " + task.placeName : ""), String(ru.tgChatId)).catch(() => {});
                            const place = task.placeName ? `\nPlace: ${task.placeName}` : '';
                            sendTelegramMessage(`You are near a task place\nTask: ${task.title}${place}`).catch(() => {});
                        }
                    }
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

function checkDueReminders() {
    try {
        const data = db.readDb();
        const now = Date.now();
        let changed = false;
        for (const task of data.tasks) {
            if (task.done || task.reminded || !task.dueAt) continue;
            if (Date.parse(task.dueAt) > now) continue;
            task.reminded = true;
            changed = true;
            const owner = data.users.find((u) => u.id === task.userId);
            const aPlace = task.placeName ? "\nPlace: " + task.placeName : "";
            if (owner && owner.tgChatId && String(owner.tgChatId) !== String(process.env.TELEGRAM_CHAT_ID || "")) {
                sendTelegramMessage("تذكير: " + task.title + aPlace, String(owner.tgChatId)).catch(() => {});
            }
            const place = task.placeName ? `\nPlace: ${task.placeName}` : '';
            sendTelegramMessage(
                `Reminder\nUser: ${owner ? owner.username : 'unknown'}\nTask: ${task.title}${place}`
            ).catch(() => {});
        }
        if (changed) db.writeDb(data);
    } catch (err) {
        console.error('[Reminders]', err.message);
    }
}

const SUMMARY_FLAG_FILE = path.join(__dirname, 'Secert', 'summary-last.txt');

function checkDailySummary() {
    try {
        if (process.env.DAILY_SUMMARY !== 'true') return;
        const sendHour = Number(process.env.SUMMARY_HOUR || 8);
        const tz = process.env.SUMMARY_TZ || 'Africa/Cairo';
        const fmt = new Intl.DateTimeFormat('en-CA', {
            timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false
        });
        const dayKey = (ms) => {
            const p = fmt.formatToParts(new Date(ms));
            const g = (t) => p.find((x) => x.type === t).value;
            return `${g('year')}-${g('month')}-${g('day')}`;
        };
        const nowParts = fmt.formatToParts(new Date());
        const hourNow = Number(nowParts.find((x) => x.type === 'hour').value) % 24;
        if (hourNow < sendHour) return;

        const today = dayKey(Date.now());
        let last = '';
        try { last = fs.readFileSync(SUMMARY_FLAG_FILE, 'utf8').trim(); } catch {}
        if (last === today) return;
        fs.mkdirSync(path.dirname(SUMMARY_FLAG_FILE), { recursive: true });
        fs.writeFileSync(SUMMARY_FLAG_FILE, today, 'utf8');

        const data = db.readDb();
        const lines = [`Memora daily summary (${today})`];
        for (const user of data.users) {
            const open = data.tasks.filter((t) => t.userId === user.id && !t.done);
            if (open.length === 0) continue;
            const overdue = open.filter((t) => t.dueAt && Date.parse(t.dueAt) < Date.now() && dayKey(Date.parse(t.dueAt)) !== today).length;
            const dueToday = open.filter((t) => t.dueAt && dayKey(Date.parse(t.dueAt)) === today).length;
            if (user.tgChatId && String(user.tgChatId) !== String(process.env.TELEGRAM_CHAT_ID || '')) {
                const mine = ["صباح الخير " + user.username, open.length + " مهمة مفتوحة، " + dueToday + " النهارده، " + overdue + " متأخرة"];
                open.slice(0, 6).forEach((t) => mine.push("- " + t.title));
                if (open.length > 6) mine.push("...و " + (open.length - 6) + " كمان");
                sendTelegramMessage(mine.join("\n").slice(0, 1200), String(user.tgChatId)).catch(() => {});
            }
            lines.push(`\n${user.username}: ${open.length} open, ${overdue} overdue, ${dueToday} due today`);
            open.slice(0, 5).forEach((t) => lines.push(`- ${t.title}`));
            if (open.length > 5) lines.push(`...and ${open.length - 5} more`);
        }
        if (lines.length === 1) lines.push('\nNo open tasks. Nice.');
        sendTelegramMessage(lines.join('\n').slice(0, 3500)).catch(() => {});
    } catch (err) {
        console.error('[Summary]', err.message);
    }
}

// A half-open or stalled connection must not hold the phone hostage. These are set on the
// server object itself, and they stay short enough that a slow phone network still works.
// (server.timeout is left alone: it would cut long APK downloads short.)
server.headersTimeout = 20 * 1000;
server.requestTimeout = 30 * 1000;
server.keepAliveTimeout = 15 * 1000;

server.listen(PORT, '0.0.0.0', () => {
    const { version } = getLocalVersion();
    console.log(`Memora v${version} running at http://localhost:${PORT}`);
    getLocalIPs().forEach((ip) => {
        console.log(`Network access: http://${ip}:${PORT}`);
    });
    initTelegramBot();
    loadBlockedIps(true);
    console.log(`Blocked IPs restored from the database: ${blockedIps.size}`);
    console.log(`Timeouts: headers ${server.headersTimeout / 1000}s, request ${server.requestTimeout / 1000}s, keep-alive ${server.keepAliveTimeout / 1000}s`);
    setInterval(checkDueReminders, 30 * 1000);
    backupDb();
    setInterval(backupDb, 6 * 60 * 60 * 1000);
    setInterval(checkDailySummary, 5 * 60 * 1000);
    startUsbCollector();
    setTimeout(() => { syncGithubRelease().catch(() => {}); }, 20 * 1000);
    setInterval(() => { syncGithubRelease().catch(() => {}); }, GITHUB_CHECK_MS);
    syncReceiveFolder().then((files) => {
        console.log(`[Receive] Synced ${files.length} item(s) into Receive/`);
    }).catch(() => {});
});
