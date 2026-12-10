// Memora for Windows: the same page as the phone, in its own window, with its own updater.
// A new build is a whole new exe here, so the shell checks the server and swaps the file.
const { app, BrowserWindow, Menu, Notification, shell, ipcMain, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const https = require('node:https');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { parseSha, verifyFile } = require('./sha');

const APP_VERSION = app.getVersion();
const REPO = 'Seif796/memora';
const CHECK_MS = 15 * 60 * 1000;
// His phone answers on Tailscale, and on the home network under whatever address the router
// gave it. 127.0.0.1 is deliberately absent: on the laptop that is the laptop itself, which
// is exactly the address that made the old build say it could not reach the server.
const KNOWN_SERVERS = [
    { base: 'http://100.96.217.181:3000', source: 'tailscale' },
    { base: 'http://192.168.100.48:3000', source: 'lan' }
];

let mainWindow = null;
let notifiedVersion = '';
let checking = false;

function configPath() {
    return path.join(app.getPath('userData'), 'memora-desktop.json');
}

function readConfig() {
    try {
        return JSON.parse(fs.readFileSync(configPath(), 'utf8'));
    } catch (err) {
        return {};
    }
}

function writeConfig(patch) {
    const next = Object.assign(readConfig(), patch || {});
    try {
        fs.mkdirSync(path.dirname(configPath()), { recursive: true });
        fs.writeFileSync(configPath(), JSON.stringify(next, null, 2));
    } catch (err) {}
    return next;
}

function serverList() {
    const list = [];
    const config = readConfig();
    const saved = String(config.server || '').replace(/\/+$/, '');
    if (saved) list.push(saved);
    for (const item of KNOWN_SERVERS) if (!list.includes(item.base)) list.push(item.base);
    const lan = String(config.lan || '').replace(/\/+$/, '');
    if (lan && !list.includes(lan)) list.push(lan);
    return list;
}

function request(url, options, redirects) {
    return new Promise((resolve, reject) => {
        const mod = url.startsWith('https:') ? https : http;
        const req = mod.get(url, options || {}, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && (redirects || 0) < 6) {
                res.resume();
                return resolve(request(res.headers.location, options, (redirects || 0) + 1));
            }
            resolve(res);
        });
        req.on('error', reject);
        req.setTimeout(15000, () => req.destroy(new Error('timeout')));
    });
}

async function getJson(url) {
    const res = await request(url, { headers: { Accept: 'application/json' } });
    if (res.statusCode !== 200) {
        res.resume();
        throw new Error('HTTP ' + res.statusCode);
    }
    let body = '';
    for await (const chunk of res) body += chunk;
    return JSON.parse(body);
}

async function getText(url) {
    const res = await request(url);
    if (res.statusCode !== 200) {
        res.resume();
        throw new Error('HTTP ' + res.statusCode);
    }
    let body = '';
    for await (const chunk of res) body += chunk;
    return body;
}

// ---- Finding the phone ----
// The laptop is a different machine from the server, so 127.0.0.1 can never work here.
// Every candidate address is probed and the reason each one failed is kept, so the window
// can say which address it tried and whether the phone is simply not running the server.
const PROBE_TIMEOUT = 2500;
const LAN_PORT = 3000;
const LAN_SCAN_TIMEOUT = 1200;
const LAN_SCAN_WORKERS = 48;

function isLoopbackHost(host) {
    const h = String(host || '').toLowerCase();
    return h === 'localhost' || h === '::1' || h === '0.0.0.0' || /^127\./.test(h);
}

function lanPrefixes() {
    const out = [];
    const nets = os.networkInterfaces();
    for (const name of Object.keys(nets)) {
        for (const net of nets[name] || []) {
            const v4 = net.family === 'IPv4' || net.family === 4;
            if (!v4 || net.internal) continue;
            const parts = String(net.address).split('.');
            if (parts.length !== 4) continue;
            const prefix = parts.slice(0, 3).join('.');
            if (!out.includes(prefix)) out.push(prefix);
        }
    }
    return out;
}

function probeOnce(base, timeoutMs) {
    const clean = String(base || '').trim().replace(/\/+$/, '');
    return new Promise((resolve) => {
        let parsed = null;
        try {
            parsed = new URL(clean + '/api/health');
        } catch (err) {
            parsed = null;
        }
        if (!parsed || !/^https?:$/.test(parsed.protocol) || !parsed.hostname) {
            return resolve({ base: clean, host: '', kind: 'bad', detail: 'العنوان مش صحيح' });
        }
        const host = parsed.hostname;
        const mod = parsed.protocol === 'https:' ? https : http;
        let settled = false;
        const finish = (result) => {
            if (settled) return;
            settled = true;
            resolve(Object.assign({ base: clean, host }, result));
        };
        const req = mod.get({
            protocol: parsed.protocol,
            hostname: host,
            port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
            path: parsed.pathname + parsed.search,
            headers: { Accept: 'application/json' },
            timeout: timeoutMs || PROBE_TIMEOUT
        }, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => { if (body.length < 4096) body += chunk; });
            res.on('end', () => {
                if (res.statusCode !== 200) return finish({ kind: 'notmemora', detail: 'HTTP ' + res.statusCode });
                try {
                    const data = JSON.parse(body);
                    if (data && data.ok) return finish({ kind: 'ok', version: String(data.version || '') });
                } catch (err) {}
                finish({ kind: 'notmemora', detail: 'الرد مش رد ميمورا' });
            });
            res.on('error', () => finish({ kind: 'noanswer', detail: 'الاتصال اتقطع' }));
        });
        req.on('timeout', () => { req.destroy(new Error('timeout')); });
        req.on('error', (err) => {
            const code = String((err && err.code) || '');
            if (code === 'ECONNREFUSED') return finish({ kind: 'down', detail: 'البورت ' + LAN_PORT + ' مقفول' });
            if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return finish({ kind: 'badname', detail: 'العنوان مش معروف' });
            if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH' || code === 'EADDRNOTAVAIL') {
                return finish({ kind: 'unreachable', detail: 'مفيش طريق للشبكة دي' });
            }
            finish({ kind: 'noanswer', detail: code || String((err && err.message) || 'timeout') });
        });
    });
}

// A saved 127.0.0.1 is the laptop looking at itself. That is a different story from a
// phone that is on but has the server stopped, and the window must not blur the two.
function classify(result) {
    if (result && result.kind !== 'ok' && isLoopbackHost(result.host)) {
        return Object.assign({}, result, { kind: 'self', detail: 'ده عنوان اللابتوب نفسه' });
    }
    return result;
}

async function probe(base, timeoutMs) {
    return classify(await probeOnce(base, timeoutMs));
}

async function scanLan(seen) {
    const attempts = [];
    let scanned = 0;
    for (const prefix of lanPrefixes()) {
        const queue = [];
        for (let i = 1; i <= 254; i++) queue.push(prefix + '.' + i);
        const up = [];
        let hit = null;
        const worker = async () => {
            while (queue.length && !hit) {
                const host = queue.shift();
                const base = 'http://' + host + ':' + LAN_PORT;
                if (seen.has(base)) continue;
                seen.add(base);
                scanned += 1;
                const result = await probeOnce(base, LAN_SCAN_TIMEOUT);
                if (result.kind === 'ok') {
                    hit = Object.assign({ source: 'lan' }, result);
                    return;
                }
                if (result.kind === 'down' || result.kind === 'notmemora') up.push(host);
            }
        };
        await Promise.all(Array.from({ length: LAN_SCAN_WORKERS }, worker));
        if (up.length) {
            attempts.push({
                base: prefix + '.0/24',
                kind: 'scan',
                detail: 'أجهزة بترد على الشبكة: ' + up.slice(0, 4).join(', ')
            });
        }
        if (hit) return { hit, attempts, scanned };
    }
    return { hit: null, attempts, scanned };
}

// Saved address first, then Tailscale, then the LAN he was on last time, then a short scan
// of the network this laptop is on. The first one that answers /api/health wins.
async function discover(saved) {
    const config = readConfig();
    const attempts = [];
    const seen = new Set();
    const candidates = [];
    const add = (base, source) => {
        const clean = String(base || '').trim().replace(/\/+$/, '');
        if (!clean || seen.has(clean)) return;
        seen.add(clean);
        candidates.push({ base: clean, source });
    };
    add(saved, 'saved');
    for (const item of KNOWN_SERVERS) add(item.base, item.source);
    add(config.lan, 'lan');

    for (const item of candidates) {
        const result = await probe(item.base, PROBE_TIMEOUT);
        attempts.push(Object.assign({ source: item.source }, result));
        if (result.kind === 'ok') return { ok: true, server: result.base, source: item.source, attempts };
    }

    const scan = await scanLan(seen);
    attempts.push.apply(attempts, scan.attempts);
    if (scan.hit) {
        attempts.push(Object.assign({ source: 'lan' }, scan.hit));
        return { ok: true, server: scan.hit.base, source: 'lan', attempts, scanned: scan.scanned };
    }
    return { ok: false, attempts, scanned: scan.scanned };
}

function rememberServer(hit) {
    const patch = { server: hit.base };
    if (hit.source === 'lan') patch.lan = hit.base;
    writeConfig(patch);
    return patch;
}

// The published fingerprint of an exe. The release carries a .sha256 file next to the
// exe; version.json on the server carries the same value as a second source.
async function expectedDesktopSha(version) {
    // The control exe lives under its own release tag, control-v<version>, next to a .sha256
    // file. The old code looked under v<version>, which never existed, so every download
    // failed its fingerprint check.
    const names = [desktopAssetName(version) + '.sha256', `MemoraControl-${version}.exe.sha256`];
    for (const name of names) {
        try {
            const found = parseSha(await getText(desktopAssetUrl(version, name)));
            if (found) return found;
        } catch (err) {}
    }
    for (const base of serverList()) {
        try {
            const info = await getJson(base + '/api/update/check');
            const found = parseSha(String((info && (info.controlSha256 || info.desktopSha256)) || ''));
            if (found) return found;
        } catch (err) {}
    }
    return '';
}

function newer(candidate, current) {
    const a = String(candidate || '0').split('.');
    const b = String(current || '0').split('.');
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const left = parseInt(a[i] || '0', 10) || 0;
        const right = parseInt(b[i] || '0', 10) || 0;
        if (left > right) return true;
        if (left < right) return false;
    }
    return false;
}

// An installed copy updates by running the new setup quietly; a portable copy swaps the exe.
function isInstalledBuild() {
    return !process.env.PORTABLE_EXECUTABLE_FILE;
}

// Published as a setup file now: double-clicking it installs the app and its shortcut.
function desktopAssetName(version) {
    return `MemoraControl-Setup-${version}.exe`;
}

function desktopAssetNames(version) {
    return [desktopAssetName(version), `MemoraControl-${version}.exe`];
}

// The control panel keeps its own release line, apart from the phone app's version tags.
function desktopAssetUrl(version, name) {
    return `https://github.com/${REPO}/releases/download/control-v${version}/${name || desktopAssetName(version)}`;
}

async function assetExists(version) {
    for (const name of desktopAssetNames(version)) {
        try {
            const res = await request(desktopAssetUrl(version, name), { method: 'HEAD' });
            res.resume();
            if (res.statusCode === 200) return true;
        } catch (err) {}
    }
    return false;
}

// The control panel has its own version line, kept in version.json next to the app's.
async function checkForUpdate() {
    if (process.env.MEMORA_FAKE_UPDATE) {
        const fake = String(process.env.MEMORA_FAKE_UPDATE);
        return { latestVersion: fake, update: newer(fake, APP_VERSION), server: 'test', notes: '' };
    }
    let info = null;
    try {
        info = await getJson(`https://raw.githubusercontent.com/${REPO}/main/version.json`);
    } catch (err) {
        return null;
    }
    const latest = String((info && info.controlVersion) || '');
    if (!latest) return null;
    // The phone app's own latest version travels with it: a current control app talking to a
    // server that is ten versions behind must never be told "you are up to date".
    const appLatest = String((info && info.version) || '');
    const notes = String((info && info.controlNotes) || '');
    if (!newer(latest, APP_VERSION)) return { latestVersion: latest, appVersion: appLatest, update: false, server: 'github', notes };
    if (!(await assetExists(latest))) return { latestVersion: latest, appVersion: appLatest, update: false, server: 'github', notes, noBuild: true };
    return { latestVersion: latest, appVersion: appLatest, update: true, server: 'github', notes };
}

async function downloadTo(url, destination) {
    const res = await request(url);
    if (res.statusCode !== 200) {
        res.resume();
        throw new Error('HTTP ' + res.statusCode);
    }
    await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(destination);
        res.pipe(out);
        out.on('finish', () => out.close(resolve));
        out.on('error', reject);
        res.on('error', reject);
    });
    return fs.statSync(destination).size;
}

// Windows cannot replace a running exe, so a tiny script waits for this one to exit, swaps
// the file and starts the new build.
function swapAndRestart(downloaded) {
    const target = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
    const script = path.join(os.tmpdir(), `memora-update-${Date.now()}.cmd`);
    const lines = [
        '@echo off',
        'timeout /t 2 /nobreak >nul',
        ':retry',
        `move /y "${downloaded}" "${target}" >nul 2>&1`,
        'if errorlevel 1 (',
        '  timeout /t 2 /nobreak >nul',
        '  goto retry',
        ')',
        `start "" "${target}"`,
        'del "%~f0"'
    ];
    fs.writeFileSync(script, lines.join('\r\n'), 'utf8');
    spawn('cmd.exe', ['/c', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

function showNotification(info) {
    if (!Notification.isSupported()) return;
    const note = new Notification({
        title: `فيه تحديث جديد لميمورا v${info.latestVersion}`,
        body: 'دوس هنا تفتح التطبيق، وهتلاقي زرار التحديث جاهز.'
    });
    note.on('click', () => {
        if (mainWindow) {
            mainWindow.show();
            mainWindow.focus();
        }
    });
    note.show();
}

async function backgroundCheck() {
    if (checking) return;
    checking = true;
    try {
        const info = await checkForUpdate();
        if (info && info.update && info.latestVersion !== notifiedVersion) {
            notifiedVersion = info.latestVersion;
            writeConfig({ notifiedVersion });
            showNotification(info);
        }
    } catch (err) {
    } finally {
        checking = false;
    }
}

// First run of the downloaded file puts the app on this PC: one copy in the user's
// own folder and one shortcut on the desktop. Later launches come from that shortcut.
function ensureInstalled() {
    if (process.platform !== 'win32') return;
    const portable = process.env.PORTABLE_EXECUTABLE_FILE;
    if (!portable) return;
    const config = readConfig();
    const dir = path.join(process.env.LOCALAPPDATA || app.getPath('userData'), 'Memora');
    const target = path.join(dir, 'Memora.exe');
    if (config.installed === target && fs.existsSync(target)) return;
    try {
        fs.mkdirSync(dir, { recursive: true });
        if (path.resolve(portable) !== path.resolve(target)) fs.copyFileSync(portable, target);
        const desktop = app.getPath('desktop');
        const link = path.join(desktop, 'Memora.lnk');
        const script = [
            '$s = (New-Object -ComObject WScript.Shell).CreateShortcut(' + JSON.stringify(link) + ');',
            '$s.TargetPath = ' + JSON.stringify(target) + ';',
            '$s.WorkingDirectory = ' + JSON.stringify(dir) + ';',
            '$s.IconLocation = ' + JSON.stringify(target + ',0') + ';',
            '$s.Save()'
        ].join(' ');
        spawn('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', script], { windowsHide: true, stdio: 'ignore' });
        writeConfig({ installed: target });
    } catch (err) {
    }
}

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1140,
        height: 840,
        minWidth: 820,
        minHeight: 620,
        title: 'Memora Control',
        // The window and taskbar carry the Memora logo, not Electron's default icon.
        icon: path.join(__dirname, 'build-icon.png'),
        backgroundColor: '#0a0e13',
        autoHideMenuBar: true,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: false,
            nodeIntegration: false,
            // The page talks to his phone over plain http, so the browser-level CORS and
            // mixed-content rules would block every call. This is his own machine and his
            // own server.
            webSecurity: false
        }
    });
    Menu.setApplicationMenu(null);
    // The page needs its own version for the new-build badge on the logo.
    mainWindow.loadFile(path.join(__dirname, 'web', 'index.html'), { query: { v: APP_VERSION } });
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        if (/^https?:/i.test(url)) shell.openExternal(url);
        return { action: 'deny' };
    });
    mainWindow.webContents.on('did-finish-load', () => {
        if (lastUpdateMessage && mainWindow) {
            mainWindow.webContents.send('memora:update-result', lastUpdateMessage);
        }
    });
    mainWindow.on('closed', () => {
        mainWindow = null;
    });
    // Test hook: MEMORA_SHOT=/path.png saves a picture of the window and quits.
    if (process.env.MEMORA_SHOT) {
        setTimeout(async () => {
            try {
                if (process.env.MEMORA_SHOT_CLICK) {
                    await mainWindow.webContents.executeJavaScript(process.env.MEMORA_SHOT_CLICK).catch(() => {});
                    await new Promise((r) => setTimeout(r, 2500));
                }
                const image = await mainWindow.webContents.capturePage();
                fs.writeFileSync(process.env.MEMORA_SHOT, image.toPNG());
            } catch (err) {}
            app.quit();
        }, Number(process.env.MEMORA_SHOT_DELAY || 7000));
    }
}

ipcMain.handle('memora:version', () => APP_VERSION);

// What the phone needs to say which machine is asking: the PC's name, the Windows user on it
// and the address the phone will see. Nothing secret, only what identifies the laptop.
ipcMain.handle('memora:device-info', () => {
    let ip = '';
    const nets = os.networkInterfaces();
    for (const name of Object.keys(nets)) {
        for (const net of nets[name] || []) {
            const v4 = net.family === 'IPv4' || net.family === 4;
            if (!ip && v4 && !net.internal) ip = net.address;
        }
    }
    let user = '';
    try { user = os.userInfo().username || ''; } catch (err) {}
    return { host: os.hostname(), user, ip, platform: process.platform, version: APP_VERSION };
});

ipcMain.handle('memora:check', async () => {
    try {
        return (await checkForUpdate()) || { latestVersion: '', update: false };
    } catch (err) {
        return { latestVersion: '', update: false, error: String(err && err.message) };
    }
});

ipcMain.handle('memora:server', (event, url) => {
    const clean = String(url || '').trim().replace(/\/+$/, '');
    if (clean) writeConfig({ server: clean });
    return { ok: true, server: clean };
});

// The page asks for a server; this side does the network work so a failure carries a
// reason instead of the renderer's generic "Failed to fetch".
ipcMain.handle('memora:discover', async (event, saved) => {
    try {
        const result = await discover(saved);
        if (result.ok) rememberServer(result);
        return result;
    } catch (err) {
        return { ok: false, attempts: [], error: String((err && err.message) || err) };
    }
});

ipcMain.handle('memora:probe', async (event, url) => {
    try {
        const result = await probe(url, PROBE_TIMEOUT);
        if (result.kind === 'ok') rememberServer({ base: result.base, source: 'saved' });
        return result;
    } catch (err) {
        return { base: String(url || ''), kind: 'bad', detail: String((err && err.message) || err) };
    }
});

// Where the setup puts the app, so the script can start it again afterwards.
function installedExePath() {
    const base = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Local');
    return path.join(base, 'Programs', 'Memora Control', 'Memora Control.exe');
}

function updateStatePath() {
    return path.join(app.getPath('userData'), 'update-state.json');
}

function readUpdateState() {
    try { return JSON.parse(fs.readFileSync(updateStatePath(), 'utf8')); } catch (err) { return null; }
}

function writeUpdateState(state) {
    try { fs.writeFileSync(updateStatePath(), JSON.stringify(state || {}), 'utf8'); } catch (err) {}
}

function clearUpdateState() {
    try { fs.unlinkSync(updateStatePath()); } catch (err) {}
}

// An installer replaces the whole app and rebuilds its shortcuts, so it is started after this
// process is gone. A portable exe is swapped in place by the script above.
//
// The setup runs quietly and then the app is opened again by the script itself: an update that
// ends on an empty desktop looks exactly like a crash. The setup's exit code is written next to
// the app's own data, so the build that comes back can say out loud that it did not take.
function runInstaller(downloaded, version) {
    const script = path.join(os.tmpdir(), `memora-control-setup-${Date.now()}.cmd`);
    const rcFile = path.join(app.getPath('userData'), 'update-rc.txt');
    try { fs.unlinkSync(rcFile); } catch (err) {}
    writeUpdateState({ version: String(version || ''), phase: 'installing', at: new Date().toISOString(), rcFile });
    const target = installedExePath();
    const home = process.env.USERPROFILE || '';
    const desktopLink = path.join(home, 'Desktop', 'Memora Control.lnk');
    const startLink = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Memora Control.lnk');
    const lines = [
        '@echo off',
        'timeout /t 3 /nobreak >nul',
        // PowerShell waits for the whole process tree, which cmd's start /wait does not do
        // when the setup raises an elevation prompt.
        `powershell -NoProfile -WindowStyle Hidden -Command "Start-Process -FilePath '${downloaded}' -ArgumentList '/S' -Wait"`,
        'set RC=%ERRORLEVEL%',
        `>"${rcFile}" echo %RC%`,
        // Let the installer finish writing before anything is started.
        'timeout /t 2 /nobreak >nul',
        `if exist "${target}" start "" "${target}"`,
        `if not exist "${target}" if exist "${desktopLink}" start "" "${desktopLink}"`,
        `if not exist "${target}" if not exist "${desktopLink}" if exist "${startLink}" start "" "${startLink}"`,
        `if not exist "${target}" if not exist "${desktopLink}" if not exist "${startLink}" start "" "${process.execPath}"`,
        'del "%~f0"'
    ];
    fs.writeFileSync(script, lines.join('\r\n'), 'utf8');
    spawn('cmd.exe', ['/c', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

// Runs on the build that comes back after an install. Silence is what made the last failure
// look like a crash, so a failed install becomes a line at the top of the window.
let lastUpdateMessage = '';
function reportLastUpdate() {
    const state = readUpdateState();
    if (!state || state.phase !== 'installing') return;
    const wanted = String(state.version || '');
    if (wanted && !newer(wanted, APP_VERSION)) { clearUpdateState(); return; } // it landed
    if (state.shown) return; // he has already been told once; the note stays until a build arrives
    let rc = '';
    try { rc = String(fs.readFileSync(String(state.rcFile || ''), 'utf8')).trim(); } catch (err) {}
    writeUpdateState(Object.assign({}, state, { shown: true }));
    const why = rc && rc !== '0' ? `التثبيت رجع بكود ${rc}.` : 'التثبيت ماخلّصش.';
    lastUpdateMessage = `التحديث لـ v${wanted || '?'} ماحصلش. ${why} إنت لسه على v${APP_VERSION}. دوس «تحديث» وجرّب تاني.`;
}

async function installUpdate(version) {
    if (process.platform !== 'win32') return { ok: false, error: 'Windows only' };
    try {
        const file = path.join(os.tmpdir(), desktopAssetName(version));
        let downloaded = false;
        let usedName = '';
        for (const name of desktopAssetNames(version)) {
            try {
                await downloadTo(desktopAssetUrl(version, name), file);
                downloaded = true;
                usedName = name;
                break;
            } catch (err) {}
        }
        if (!downloaded) return { ok: false, error: 'مش لاقي ملف التحديث على جيت هاب.' };
        // Never replace this exe with a file whose fingerprint does not match the one
        // published for that version.
        const expected = await expectedDesktopSha(version);
        const check = await verifyFile(file, expected);
        if (!check.ok) {
            try { fs.unlinkSync(file); } catch (err) {}
            return {
                ok: false,
                error: check.reason === 'missing'
                    ? 'مفيش بصمة منشورة للملف ده، مش هثبّته.'
                    : 'الملف اللي نزل مش مطابق للبصمة، اترفض.'
            };
        }
        if (/^MemoraControl-Setup-/i.test(usedName)) {
            runInstaller(file, version);
            setTimeout(() => app.quit(), 600);
            return { ok: true };
        }
        swapAndRestart(file);
        setTimeout(() => app.quit(), 400);
        return { ok: true };
    } catch (err) {
        return { ok: false, error: String((err && err.message) || err) };
    }
}

ipcMain.handle('memora:install', (event, version) => installUpdate(version));

// One tap is the app itself: a newer build is downloaded and applied on launch,
// so there is no separate release or install step to remember.
async function autoUpdateOnLaunch() {
    try {
        const info = await checkForUpdate();
        if (info && info.update && info.latestVersion) {
            const result = await installUpdate(info.latestVersion);
            if (!result || !result.ok) showNotification(info);
        }
    } catch (err) {}
}

const single = app.requestSingleInstanceLock();
if (!single) {
    app.quit();
} else {
    app.on('second-instance', () => {
        if (mainWindow) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.show();
            mainWindow.focus();
        }
    });
    app.whenReady().then(() => {
        notifiedVersion = String(readConfig().notifiedVersion || '');
        ensureInstalled();
        reportLastUpdate();
        createWindow();
        setTimeout(autoUpdateOnLaunch, 3000);
        setTimeout(backgroundCheck, 8000);
        setInterval(backgroundCheck, CHECK_MS);
    });
    app.on('window-all-closed', () => app.quit());
}
