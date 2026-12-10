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
const DEFAULT_SERVERS = ['http://100.96.217.181:3000', 'http://127.0.0.1:3000'];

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
    const saved = String(readConfig().server || '').replace(/\/+$/, '');
    if (saved) list.push(saved);
    for (const base of DEFAULT_SERVERS) if (!list.includes(base)) list.push(base);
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

// The published fingerprint of an exe. The release carries a .sha256 file next to the
// exe; version.json on the server carries the same value as a second source.
async function expectedDesktopSha(version) {
    try {
        const text = await getText(`https://github.com/${REPO}/releases/download/v${version}/${desktopAssetName(version)}.sha256`);
        const found = parseSha(text);
        if (found) return found;
    } catch (err) {}
    for (const base of serverList()) {
        try {
            const info = await getJson(base + '/api/update/check');
            if (info && info.desktopSha256) return String(info.desktopSha256).trim().toLowerCase();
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
    return `MemoraDesktop-Setup-${version}.exe`;
}

// Older releases used the plain name; keep reading them so an update never dead-ends.
function desktopAssetNames(version) {
    return [desktopAssetName(version), `MemoraDesktop-${version}.exe`];
}

function desktopAssetUrl(version, name) {
    return `https://github.com/${REPO}/releases/download/v${version}/${name || desktopAssetName(version)}`;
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

// The phone's server is the one watching GitHub, so this is one small request.
async function checkForUpdate() {
    if (process.env.MEMORA_FAKE_UPDATE) {
        const fake = String(process.env.MEMORA_FAKE_UPDATE);
        return { latestVersion: fake, update: newer(fake, APP_VERSION), server: 'test', notes: 'نسخة تجربة' };
    }
    let latest = '';
    let notes = '';
    let from = '';
    for (const base of serverList()) {
        try {
            const info = await getJson(base + '/api/update/check');
            if (info && info.latestVersion) {
                latest = String(info.latestVersion);
                notes = String(info.notes || '');
                from = base;
                break;
            }
        } catch (err) {}
    }
    if (!latest) return null;
    if (!newer(latest, APP_VERSION)) return { latestVersion: latest, update: false, server: from, notes };
    if (!(await assetExists(latest))) return { latestVersion: latest, update: false, server: from, notes, noBuild: true };
    return { latestVersion: latest, update: true, server: from, notes };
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
        width: 470,
        height: 940,
        minWidth: 380,
        minHeight: 600,
        title: 'Memora',
        backgroundColor: '#0b1220',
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
    mainWindow.loadFile(path.join(__dirname, 'web', 'index.html'));
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        if (/^https?:/i.test(url)) shell.openExternal(url);
        return { action: 'deny' };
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

async function installUpdate(version) {
    if (process.platform !== 'win32') return { ok: false, error: 'Windows only' };
    try {
        const file = path.join(os.tmpdir(), desktopAssetName(version));
        let downloaded = false;
        for (const name of desktopAssetNames(version)) {
            try {
                await downloadTo(desktopAssetUrl(version, name), file);
                downloaded = true;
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
        createWindow();
        setTimeout(autoUpdateOnLaunch, 3000);
        setTimeout(backgroundCheck, 8000);
        setInterval(backgroundCheck, CHECK_MS);
    });
    app.on('window-all-closed', () => app.quit());
}
