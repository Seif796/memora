const TOKEN_KEY = 'memora_auth_token';
const API_URL_KEY = 'memora_api_url';
const BACKUP_URL_KEY = 'memora_backup_url';

// Support optional ?server=...&backup=... URLs when hosted on GitHub Pages
const urlParams = new URLSearchParams(window.location.search);
if (urlParams.has('server')) {
    const customUrl = urlParams.get('server').trim().replace(/\/+$/, '');
    if (customUrl) localStorage.setItem(API_URL_KEY, customUrl);
    else localStorage.removeItem(API_URL_KEY);
}
if (urlParams.has('backup')) {
    const backupUrl = urlParams.get('backup').trim().replace(/\/+$/, '');
    if (backupUrl) localStorage.setItem(BACKUP_URL_KEY, backupUrl);
    else localStorage.removeItem(BACKUP_URL_KEY);
}
const API_BASE = localStorage.getItem(API_URL_KEY) || '';
const BACKUP_BASE = localStorage.getItem(BACKUP_URL_KEY) || '';

function getServerList() {
    const list = [];
    if (API_BASE) list.push(API_BASE);
    else list.push('');

    if (BACKUP_BASE && BACKUP_BASE !== API_BASE) {
        list.push(BACKUP_BASE);
    } else if (!API_BASE && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
        list.push('http://127.0.0.1:3001');
    }
    return list;
}

// Auth elements
const authView = document.getElementById('auth-view');
const loadingView = document.getElementById('loading-view');
const appView = document.getElementById('app-view');
const userBar = document.getElementById('user-bar');
const userGreeting = document.getElementById('user-greeting');
const signoutBtn = document.getElementById('signout-btn');
const adminToggleBtn = document.getElementById('admin-toggle-btn');
const adminPanel = document.getElementById('admin-panel');
const adminStats = document.getElementById('admin-stats');
const adminUsers = document.getElementById('admin-users');
const systemVersionBadge = document.getElementById('system-version-badge');
const usbLogList = document.getElementById('usb-log-list');
const usbLogSummary = document.getElementById('usb-log-summary');
const usbLogRefresh = document.getElementById('usb-log-refresh');
const webClosedScreen = document.getElementById('web-closed-screen');
const webClosedRetry = document.getElementById('web-closed-retry');

const updateBanner = document.getElementById('update-banner');
const updateTitle = document.getElementById('update-title');
const updateNotes = document.getElementById('update-notes');
const applyUpdateBtn = document.getElementById('apply-update-btn');

const authTabsContainer = document.querySelector('.auth-tabs');
const authTabs = document.querySelectorAll('.auth-tab');
const authForm = document.getElementById('auth-form');
const authIdentifier = document.getElementById('auth-identifier');
const authUsername = document.getElementById('auth-username');
const authEmail = document.getElementById('auth-email');
const authPhone = document.getElementById('auth-phone');
const authPassword = document.getElementById('auth-password');
const authError = document.getElementById('auth-error');
const authSubmitBtn = document.getElementById('auth-submit-btn');
const authBtnLabel = authSubmitBtn.querySelector('.btn-label');
const authSpinner = authSubmitBtn.querySelector('.spinner');
const otpForm = document.getElementById('otp-form');
const otpInfo = document.getElementById('otp-info');
const authOtp = document.getElementById('auth-otp');
const otpError = document.getElementById('otp-error');
const backAuthBtn = document.getElementById('back-auth-btn');

// Task elements
const taskForm = document.getElementById('task-form');
const titleInput = document.getElementById('task-title');
const noteInput = document.getElementById('task-note');
const placeInput = document.getElementById('place-name');
const latInput = document.getElementById('task-lat');
const lngInput = document.getElementById('task-lng');
const radiusInput = document.getElementById('task-radius');
const dueInput = document.getElementById('task-due');

const taskList = document.getElementById('task-list');
const totalCount = document.getElementById('total-count');
const doneCount = document.getElementById('done-count');
const activeCount = document.getElementById('active-count');
const overdueCount = document.getElementById('overdue-count');
const percentCount = document.getElementById('percent-count');
const alertBox = document.getElementById('alert-box');

const enablePermsBtn = document.getElementById('enable-perms-btn');
const useMyLocBtn = document.getElementById('use-my-loc-btn');
const quickAddBtn = document.getElementById('quick-add-btn');
const filterBtns = document.querySelectorAll('.filter-btn');
const searchInput = document.getElementById('search-input');

const locDot = document.getElementById('loc-dot');
const locStatus = document.getElementById('loc-status');
const notifDot = document.getElementById('notif-dot');
const notifStatus = document.getElementById('notif-status');

let authMode = 'login';
let authToken = localStorage.getItem(TOKEN_KEY) || '';
let currentUser = null;
let pendingOtpPhone = '';
let tasks = [];
let currentFilter = 'all';
let searchText = '';
let userCoords = null;
let watchId = null;

const QUEUE_KEY = "memora-queue";
function queueSafe(path, body) {
    const p = String(path || "").toLowerCase();
    if (p.indexOf("/api/auth/") > -1) return false;
    let raw = "";
    try { raw = typeof body === "string" ? body : body ? JSON.stringify(body) : ""; } catch (e) { raw = ""; }
    if (/"(pass|password|passwd|token|secret|otp|pin)"\s*:/i.test(raw)) return false;
    return true;
}
function queuePurge() {
    try {
        const q = JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]");
        if (!Array.isArray(q) || !q.length) return 0;
        const keep = q.filter((it) => queueSafe(it && it.path, it && it.body));
        if (keep.length !== q.length) localStorage.setItem(QUEUE_KEY, JSON.stringify(keep));
        return q.length - keep.length;
    } catch (e) { return 0; }
}
function queuePush(path, options) {
    if (!queueSafe(path, options && options.body)) return;
    try {
        const q = JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]");
        q.push({ path: path, method: (options.method || "GET").toUpperCase(), body: options.body || null, at: Date.now() });
        localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-50)));
    } catch (e) {}
}
queuePurge();
function queueCount() { try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]").length; } catch (e) { return 0; } }
async function flushQueue() {
    queuePurge();
    let q = [];
    try { q = JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]"); } catch (e) { return 0; }
    if (!Array.isArray(q) || !q.length) return 0;
    const left = [];
    let done = 0;
    for (const it of q) {
        let ok = false;
        for (const base of getServerList()) {
            try {
                const res = await fetch(`${base}${it.path}`, { method: it.method, headers: { "Content-Type": "application/json", ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}) }, body: it.body || undefined });
                if (res.ok || res.status === 401 || res.status === 403) { ok = true; break; }
            } catch (e) {}
        }
        if (ok) done++; else left.push(it);
    }
    localStorage.setItem(QUEUE_KEY, JSON.stringify(left));
    return done;
}
window.addEventListener("online", () => { flushQueue().then((n) => { if (n && typeof loadTasks === "function") loadTasks(); }); });

async function api(path, options = {}) {
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (authToken) {
        headers.Authorization = `Bearer ${authToken}`;
    }

    const isFileProtocol = window.location.protocol === 'file:';
    if (!isFileProtocol) {
        for (const base of getServerList()) {
            try {
                const res = await fetch(`${base}${path}`, { ...options, headers });
                const contentType = res.headers.get('content-type') || '';
                if (contentType.includes('application/json')) {
                    const data = await res.json();
                    if (res.status === 429 || data.forceLogout) {
                        authToken = '';
                        localStorage.removeItem(TOKEN_KEY);
                        pendingOtpPhone = '';
                        tasks = [];
                        if (watchId !== null) {
                            navigator.geolocation.clearWatch(watchId);
                            watchId = null;
                        }
                        if (typeof otpForm !== 'undefined' && otpForm) otpForm.classList.add('hidden');
                        if (typeof authForm !== 'undefined' && authForm) {
                            authForm.classList.remove('hidden');
                            authForm.reset();
                        }
                        showAuthView();
                        setTimeout(() => window.location.reload(), 2000);
                        throw new Error(data.error || 'Too many failed attempts! Restarting...');
                    }
                    if (!res.ok) {
                        throw new Error(data.error || 'Request failed');
                    }
                    return data;
                }
            } catch (err) {
                if (err && err.message && err.message !== 'Failed to fetch') {
                    throw err;
                }
                // Try next backup server on network failure
            }
        }
    }

    const out = await localApi(path, options);
    if ((options.method || "GET").toUpperCase() !== "GET") queuePush(path, options);
    return out;
}

async function hashPassword(password) {
    const saltBytes = crypto.getRandomValues(new Uint8Array(16));
    const salt = Array.from(saltBytes, (b) => b.toString(16).padStart(2, '0')).join('');
    const encoded = new TextEncoder().encode(`${salt}:${password}`);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    const hash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    return `${salt}:${hash}`;
}

async function verifyPassword(password, storedHash) {
    const [salt, expected] = String(storedHash || '').split(':');
    if (!salt || !expected) return false;
    const encoded = new TextEncoder().encode(`${salt}:${password}`);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    const actual = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    return actual === expected;
}

async function localApi(path, options = {}) {
    const body = options.body ? JSON.parse(options.body) : {};
    const method = (options.method || 'GET').toUpperCase();
    const users = JSON.parse(localStorage.getItem('memora_local_users') || '[]');
    const sessions = JSON.parse(localStorage.getItem('memora_local_sessions') || '{}');
    const tasksMap = JSON.parse(localStorage.getItem('memora_local_tasks') || '{}');

    if (method === 'POST' && path === '/api/auth/signup') {
        const username = String(body.username || '').trim();
        const email = String(body.email || '').trim().toLowerCase();
        const phone = String(body.phone || '').trim();
        const password = String(body.password || '');

        if (!username || !email || !email.includes('@') || password.length < 10) {
            throw new Error('Please enter a valid username, email, and password (min 10 characters)');
        }
        if (users.some((u) => u.email === email)) {
            throw new Error('This email is already registered');
        }
        if (users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
            throw new Error('This username is already taken');
        }

        const passwordHash = await hashPassword(password);
        const user = { id: Date.now(), username, email, phone, role: 'user', passwordHash };
        users.push(user);
        localStorage.setItem('memora_local_users', JSON.stringify(users));

        const tokenBytes = crypto.getRandomValues(new Uint8Array(24));
        const token = 'local_' + Array.from(tokenBytes, (b) => b.toString(16).padStart(2, '0')).join('');
        sessions[token] = user.id;
        localStorage.setItem('memora_local_sessions', JSON.stringify(sessions));
        return { token, user: { id: user.id, username, email, phone, role: user.role } };
    }

    if (method === 'POST' && path === '/api/auth/login') {
        const identifier = String(body.identifier || '').trim().toLowerCase();
        const password = String(body.password || '');
        const user = users.find(
            (u) => u.email === identifier || u.username.toLowerCase() === identifier
        );
        if (!user || !(await verifyPassword(password, user.passwordHash))) {
            throw new Error('Invalid email/username or password');
        }

        const tokenBytes = crypto.getRandomValues(new Uint8Array(24));
        const token = 'local_' + Array.from(tokenBytes, (b) => b.toString(16).padStart(2, '0')).join('');
        sessions[token] = user.id;
        localStorage.setItem('memora_local_sessions', JSON.stringify(sessions));
        return { token, user: { id: user.id, username: user.username, email: user.email, phone: user.phone, role: user.role || 'user' } };
    }

    if (method === 'POST' && path === '/api/auth/verify-otp') {
        const phone = String(body.phone || '').trim();
        const code = String(body.code || '').trim();
        const otps = JSON.parse(localStorage.getItem('memora_local_otps') || '{}');
        const entry = otps[phone];
        if (!entry || entry.code !== code) {
            throw new Error('Incorrect verification code');
        }
        const user = users.find((u) => u.id === entry.userId);
        if (!user) throw new Error('User not found');

        delete otps[phone];
        localStorage.setItem('memora_local_otps', JSON.stringify(otps));

        const token = 'local_' + Math.random().toString(36).slice(2);
        sessions[token] = user.id;
        localStorage.setItem('memora_local_sessions', JSON.stringify(sessions));
        return { token, user: { id: user.id, username: user.username, email: user.email, phone: user.phone } };
    }

    if (method === 'POST' && path === '/api/auth/signout') {
        delete sessions[authToken];
        localStorage.setItem('memora_local_sessions', JSON.stringify(sessions));
        return { ok: true };
    }

    const userId = sessions[authToken];
    const currentUser = users.find((u) => u.id === userId);
    if (!currentUser) throw new Error('Please sign in first');

    if (method === 'GET' && path === '/api/auth/me') {
        return { user: { id: currentUser.id, username: currentUser.username, email: currentUser.email, phone: currentUser.phone } };
    }

    const userTasks = tasksMap[userId] || [];
    if (method === 'GET' && path === '/api/tasks') {
        return { tasks: userTasks };
    }

    if (method === 'POST' && path === '/api/tasks') {
        const newTask = {
            id: Date.now(),
            userId,
            title: String(body.title || '').trim(),
            note: String(body.note || '').trim(),
            placeName: String(body.placeName || '').trim(),
            lat: typeof body.lat === 'number' && Number.isFinite(body.lat) ? body.lat : null,
            lng: typeof body.lng === 'number' && Number.isFinite(body.lng) ? body.lng : null,
            radius: parseInt(body.radius, 10) || 200,
            dueAt: body.dueAt || null,
            done: false,
            notified: false
        };
        userTasks.unshift(newTask);
        tasksMap[userId] = userTasks;
        localStorage.setItem('memora_local_tasks', JSON.stringify(tasksMap));
        return { task: newTask };
    }

    const match = path.match(/^\/api\/tasks\/(\d+)$/);
    if (match) {
        const taskId = Number(match[1]);
        const task = userTasks.find((t) => t.id === taskId);
        if (!task) throw new Error('Task not found');

        if (method === 'PATCH') {
            if (typeof body.done === 'boolean') task.done = body.done;
            if (typeof body.notified === 'boolean') task.notified = body.notified;
            localStorage.setItem('memora_local_tasks', JSON.stringify(tasksMap));
            return { task };
        }
        if (method === 'DELETE') {
            tasksMap[userId] = userTasks.filter((t) => t.id !== taskId);
            localStorage.setItem('memora_local_tasks', JSON.stringify(tasksMap));
            return { ok: true };
        }
    }

    throw new Error('Not found');
}

function setAuthLoading(isLoading) {
    authSubmitBtn.disabled = isLoading;
    authSpinner.classList.toggle('hidden', !isLoading);
    if (isLoading) {
        authBtnLabel.textContent = authMode === 'signup' ? 'Creating account...' : 'Logging in...';
    } else {
        authBtnLabel.textContent = authMode === 'signup' ? 'Sign Up' : 'Log In';
    }
}

authTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
        if (authMode === tab.dataset.mode) return;
        authMode = tab.dataset.mode;
        authTabs.forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');

        const isSignup = authMode === 'signup';
        authTabsContainer.classList.toggle('signup', isSignup);

        authForm.classList.remove('switching');
        void authForm.offsetWidth;
        authForm.classList.add('switching');

        authIdentifier.classList.toggle('hidden', isSignup);
        authIdentifier.required = !isSignup;

        authUsername.classList.toggle('hidden', !isSignup);
        authUsername.required = isSignup;

        authEmail.classList.toggle('hidden', !isSignup);
        authEmail.required = isSignup;

        authPhone.classList.toggle('hidden', !isSignup);

        authPassword.autocomplete = isSignup ? 'new-password' : 'current-password';
        authBtnLabel.textContent = isSignup ? 'Sign Up' : 'Log In';
        authError.classList.add('hidden');
    });
});

function showAuthView() {
    loadingView.classList.add('hidden');
    authView.classList.remove('hidden');
    appView.classList.add('hidden');
    userBar.classList.add('hidden');
}

function showLoadingView() {
    authView.classList.add('hidden');
    appView.classList.add('hidden');
    loadingView.classList.remove('hidden');
}

function showAppView(user) {
    currentUser = user;
    loadingView.classList.add('hidden');
    authView.classList.add('hidden');
    appView.classList.remove('hidden');
    userBar.classList.remove('hidden');
    userGreeting.innerHTML = '';
    const bdi = document.createElement('bdi');
    bdi.textContent = user.username;
    userGreeting.append('Hi, ', bdi);
    if (adminToggleBtn) adminToggleBtn.classList.toggle('hidden', user.role !== 'admin');
    adminPanel.classList.add('hidden');
    if (user.role === 'admin' && /[?&]panel=1/.test(location.search)) { adminPanel.classList.remove('hidden'); loadAdminOverview(); }
}

async function checkForUpdates() {
    try {
        const res = await fetch(`${API_BASE}/api/update/check`);
        if (!res.ok) return;
        const info = await res.json();
        if (info.hasUpdate) {
            updateTitle.textContent = `New Update Available: v${info.latestVersion}`;
            updateNotes.textContent = info.notes || 'A new version of Memora is ready.';
            updateBanner.classList.remove('hidden');
        }
    } catch {
        // Ignore if running in offline/static mode
    }
}

applyUpdateBtn.addEventListener('click', async () => {
    applyUpdateBtn.disabled = true;
    applyUpdateBtn.textContent = 'Updating...';
    try {
        await api('/api/update/apply', { method: 'POST' });
        updateNotes.textContent = 'Update installed! Reloading...';
        setTimeout(() => window.location.reload(), 2200);
    } catch (err) {
        applyUpdateBtn.disabled = false;
        applyUpdateBtn.textContent = 'Update Now';
        showBanner(err.message);
    }
});

async function loadUsbAccessLog() {
    if (!usbLogList || !usbLogSummary) return;
    usbLogList.textContent = '';
    try {
        const data = await api('/api/usb/access?limit=50');
        const stats = data.stats || {};
        const entries = Array.isArray(data.entries) ? data.entries : [];
        if (!entries.length) {
            usbLogSummary.textContent = 'No access attempts recorded yet.';
            const empty = document.createElement('p');
            empty.className = 'usb-log-empty';
            empty.textContent = 'Every time someone opens the flash drive, the request lands here: who asked, when, and whether you approved it.';
            usbLogList.append(empty);
            return;
        }
        usbLogSummary.textContent = `${data.total || entries.length} attempt(s) · ${stats.approved || 0} approved · ${stats.denied || 0} denied · ${stats.timeout || 0} timed out · ${stats.devices || 0} device(s)`;
        entries.forEach((entry) => {
            const row = document.createElement('div');
            row.className = 'usb-log-row';

            const left = document.createElement('div');
            const who = document.createElement('div');
            who.className = 'who';
            who.textContent = `${entry.device || 'Unknown PC'} · ${entry.user || 'Unknown user'}`;
            const meta = document.createElement('div');
            meta.className = 'meta';
            const bits = [formatUsbTime(entry.ts)];
            if (entry.ip) bits.push(entry.ip);
            if (entry.launcher) bits.push(entry.launcher);
            if (entry.method) bits.push(entry.method);
            meta.textContent = bits.join(' · ');
            left.append(who, meta);

            if (entry.newDevice || entry.night) {
                const flags = document.createElement('div');
                flags.className = 'usb-log-flags';
                if (entry.newDevice) {
                    const f = document.createElement('span');
                    f.className = 'usb-flag';
                    f.textContent = 'New device';
                    flags.append(f);
                }
                if (entry.night) {
                    const f = document.createElement('span');
                    f.className = 'usb-flag';
                    f.textContent = 'Late night';
                    flags.append(f);
                }
                left.append(flags);
            }

            const decision = String(entry.decision || 'unknown');
            const badge = document.createElement('span');
            badge.className = `usb-badge ${decision}`;
            badge.textContent = USB_DECISION_LABEL[decision] || decision;

            row.append(left, badge);
            usbLogList.append(row);
        });
    } catch (err) {
        usbLogSummary.textContent = 'Could not load the flash drive log.';
        const p = document.createElement('p');
        p.className = 'usb-log-empty';
        p.textContent = err.message;
        usbLogList.append(p);
    }
}

const USB_DECISION_LABEL = {
    approved: 'Approved',
    denied: 'Denied',
    timeout: 'Timed out',
    pending: 'Waiting',
    error: 'Error',
    'no-setup': 'No approval set',
    'auto-lock': 'Auto-locked',
    unknown: 'Unknown'
};

function formatUsbTime(value) {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value || '');
    return d.toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

let webClosedTimer = null;

async function checkWebState() {
    if (!webClosedScreen) return;
    let answer = null;
    for (const base of getServerList()) {
        try {
            const res = await fetch(`${base}/api/web/state`, { cache: 'no-store' });
            if (!res.ok) continue;
            const data = await res.json();
            answer = Boolean(data.closed);
            if (answer) break;
        } catch {
            // Try the next server in the list.
        }
    }
    if (answer === null) return; // offline or static copy: nothing to check
    if (answer) {
        webClosedScreen.classList.remove('hidden');
        if (!webClosedTimer) webClosedTimer = setInterval(checkWebState, 20000);
    } else if (!webClosedScreen.classList.contains('hidden')) {
        window.location.reload();
    }
}

async function loadAdminOverview() {
    try {
        const data = await api('/api/admin/overview');
        systemVersionBadge.textContent = `v${data.version.version}`;
        adminStats.textContent = `Users: ${data.users.length} | Tasks: ${data.tasks.length} | WhatsApp: ${data.whatsapp.status} | Telegram: ${data.telegramEnabled ? 'active' : 'off'}`;
        G(`at-count`).textContent = `Goes to ` + data.users.length + ` account(s): ` + data.users.map((u) => u.username || u.email).join(`, `);
        G(`at-res`).dataset.n = String(data.users.length);

        document.getElementById('tool-primary-url').value = localStorage.getItem(API_URL_KEY) || '';
        document.getElementById('tool-backup-url').value = data.settings.BACKUP_URL || '';
        document.getElementById('tool-port').value = data.settings.PORT || 3000;
        document.getElementById('tool-allow-signup').checked = Boolean(data.settings.ALLOW_SIGNUP);
        document.getElementById('tool-require-otp').checked = Boolean(data.settings.REQUIRE_OTP);
        document.getElementById('tool-enable-wa').checked = Boolean(data.settings.ENABLE_WHATSAPP);
        document.getElementById('tool-wa-phone').value = data.settings.WHATSAPP_BOT_PHONE || '';

        adminUsers.innerHTML = '';

        data.users.forEach((u) => {
            const row = document.createElement('div');
            row.className = 'admin-user-row';

            const info = document.createElement('span');
            info.textContent = `${u.username} (${u.email}) [${u.role}]`;
            row.append(info);

            const btns = document.createElement('div');
            btns.className = 'tool-actions';

            if (u.id !== currentUser.id) {
                const roleBtn = document.createElement('button');
                roleBtn.type = 'button';
                roleBtn.className = 'btn-secondary';
                roleBtn.textContent = u.role === 'admin' ? 'Set User' : 'Make Admin';
                roleBtn.addEventListener('click', async () => {
                    await api(`/api/admin/users/${u.id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({ role: u.role === 'admin' ? 'user' : 'admin' })
                    });
                    loadAdminOverview();
                });

                const del = document.createElement('button');
                del.type = 'button';
                del.className = 'btn-secondary';
                del.textContent = 'Remove';
                del.addEventListener('click', async () => {
                    await api(`/api/admin/users/${u.id}`, { method: 'DELETE' });
                    loadAdminOverview();
                });
                btns.append(roleBtn, del);
            }
            row.append(btns);
            adminUsers.append(row);
        });
        loadUsbAccessLog();
    } catch (err) {
        showBanner(err.message);
    }
}

document.getElementById('tool-save-servers').addEventListener('click', async () => {
    const primary = document.getElementById('tool-primary-url').value.trim().replace(/\/+$/, '');
    const backup = document.getElementById('tool-backup-url').value.trim().replace(/\/+$/, '');
    const port = Number(document.getElementById('tool-port').value) || 3000;

    if (primary) localStorage.setItem(API_URL_KEY, primary);
    else localStorage.removeItem(API_URL_KEY);

    if (backup) localStorage.setItem(BACKUP_URL_KEY, backup);
    else localStorage.removeItem(BACKUP_URL_KEY);

    await api('/api/admin/settings', {
        method: 'POST',
        body: JSON.stringify({ BACKUP_URL: backup, PORT: port })
    });
    showBanner('Server URLs & Port updated!');
});

document.getElementById('tool-save-toggles').addEventListener('click', async () => {
    await api('/api/admin/settings', {
        method: 'POST',
        body: JSON.stringify({
            ALLOW_SIGNUP: document.getElementById('tool-allow-signup').checked,
            REQUIRE_OTP: document.getElementById('tool-require-otp').checked,
            ENABLE_WHATSAPP: document.getElementById('tool-enable-wa').checked,
            WHATSAPP_BOT_PHONE: document.getElementById('tool-wa-phone').value.trim()
        })
    });
    showBanner('Auth & WhatsApp settings saved!');
});

document.getElementById('tool-save-tg').addEventListener('click', async () => {
    const token = document.getElementById('tool-tg-token').value.trim();
    if (!token) return showBanner('Enter a Telegram bot token first');
    await api('/api/admin/settings', { method: 'POST', body: JSON.stringify({ TELEGRAM_BOT_TOKEN: token }) });
    document.getElementById('tool-tg-token').value = '';
    showBanner('Telegram token updated!');
    loadAdminOverview();
});

document.getElementById('tool-send-tg').addEventListener('click', async () => {
    const msg = document.getElementById('tool-tg-msg').value.trim() || 'Test from Memora Control Center';
    const res = await api('/api/admin/telegram-test', { method: 'POST', body: JSON.stringify({ message: msg }) });
    showBanner(res.message);
});

document.getElementById('tool-add-user').addEventListener('click', async () => {
    const username = document.getElementById('tool-new-username').value.trim();
    const email = document.getElementById('tool-new-email').value.trim();
    const password = document.getElementById('tool-new-pass').value;
    const role = document.getElementById('tool-new-role').value;
    try {
        await api('/api/admin/users', { method: 'POST', body: JSON.stringify({ username, email, password, role }) });
        document.getElementById('tool-new-username').value = '';
        document.getElementById('tool-new-email').value = '';
        document.getElementById('tool-new-pass').value = '';
        showBanner('User created!');
        loadAdminOverview();
    } catch (err) {
        showBanner(err.message);
    }
});

const B = document.createElement(`div`);
B.className = `tool-box`;
B.innerHTML = `<h3>5. One Task for Every Account</h3><label>Task title</label><input id=at-title><label>Details (optional)</label><input id=at-note><label>Due time (optional)</label><input id=at-due type=datetime-local><p id=at-count></p><button type=button id=at-go class=btn-primary>Add task to every account</button><p id=at-res></p>`;
document.querySelector(`.tools-grid`).append(B);
const G = (i) => document.getElementById(i);
G(`at-go`).addEventListener(`click`, async () => {
    const b = G(`at-go`), o = G(`at-res`), t = G(`at-title`).value.trim();
    if (!t) { o.textContent = `Type a task title first.`; return; }
    const n = Number(o.dataset.n || 0);
    if (!n || !confirm(`Add this task to ` + n + ` accounts?`)) return;
    b.disabled = true; b.textContent = `Sending...`; o.textContent = ``;
    try {
        const r = await api(`/api/admin/tasks/broadcast`, { method: `POST`, body: JSON.stringify({ title: t, note: G(`at-note`).value.trim(), dueAt: G(`at-due`).value }) });
        o.textContent = `Added to ` + r.created + ` of ` + r.accounts + ` accounts.` + (r.skipped ? ` Skipped ` + r.skipped + `.` : ``);
        G(`at-title`).value = ``; G(`at-note`).value = ``; G(`at-due`).value = ``;
        loadAdminOverview();
    } catch (e) { o.textContent = e.message; }
    b.disabled = false; b.textContent = `Add task to every account`;
});

document.getElementById('tool-sync-now').addEventListener('click', async () => {
    const res = await api('/api/admin/sync-now', { method: 'POST' });
    showBanner(`DB synced to backup (${res.backupUrl})`);
});

document.getElementById('tool-export-db').addEventListener('click', async () => {
    const dbData = await api('/api/admin/export-db');
    const blob = new Blob([JSON.stringify(dbData, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `memora-backup-${Date.now()}.json`;
    a.click();
});

document.getElementById('tool-check-update').addEventListener('click', () => checkForUpdates());

document.getElementById('tool-restart-srv').addEventListener('click', async () => {
    await api('/api/admin/restart', { method: 'POST' });
    showBanner('Restarting server...');
    setTimeout(() => window.location.reload(), 2000);
});

if (adminToggleBtn) adminToggleBtn.addEventListener('click', () => {
    const willOpen = adminPanel.classList.contains('hidden');
    adminPanel.classList.toggle('hidden');
    if (willOpen) loadAdminOverview();
});

authForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    authError.classList.add('hidden');
    setAuthLoading(true);

    try {
        const endpoint = authMode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
        const payload = authMode === 'signup'
            ? {
                username: authUsername.value.trim(),
                email: authEmail.value.trim(),
                phone: authPhone.value.trim(),
                password: authPassword.value
            }
            : {
                identifier: authIdentifier.value.trim(),
                password: authPassword.value
            };

        const data = await api(endpoint, {
            method: 'POST',
            body: JSON.stringify(payload)
        });

        if (data.requiresOtp) {
            pendingOtpPhone = data.phone;
            otpInfo.textContent = `A 6-digit verification code has been sent on WhatsApp to ${data.phone}. Enter it below:`;
            authForm.classList.add('hidden');
            otpForm.classList.remove('hidden');
            otpError.classList.add('hidden');
            authOtp.focus();
            return;
        }

        authToken = data.token;
        localStorage.setItem(TOKEN_KEY, authToken);
        authForm.reset();

        showLoadingView();
        await Promise.all([
            loadTasks(),
            new Promise((resolve) => setTimeout(resolve, 900))
        ]);

        showAppView(data.user);
        updateNotificationUI();
        requestPermissions();
    } catch (err) {
        authError.textContent = err.message;
        authError.classList.remove('hidden');
    } finally {
        setAuthLoading(false);
    }
});

otpForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    otpError.classList.add('hidden');

    const code = authOtp.value.trim();
    if (!code) return;

    try {
        const data = await api('/api/auth/verify-otp', {
            method: 'POST',
            body: JSON.stringify({ phone: pendingOtpPhone, code })
        });

        authToken = data.token;
        localStorage.setItem(TOKEN_KEY, authToken);
        authForm.reset();
        otpForm.reset();
        otpForm.classList.add('hidden');
        authForm.classList.remove('hidden');

        showLoadingView();
        await Promise.all([
            loadTasks(),
            new Promise((resolve) => setTimeout(resolve, 900))
        ]);

        showAppView(data.user);
        updateNotificationUI();
        requestPermissions();
    } catch (err) {
        otpError.textContent = err.message;
        otpError.classList.remove('hidden');
    }
});

backAuthBtn.addEventListener('click', () => {
    otpForm.classList.add('hidden');
    authForm.classList.remove('hidden');
    otpError.classList.add('hidden');
});

signoutBtn.addEventListener('click', async () => {
    try {
        await api('/api/auth/signout', { method: 'POST' });
    } catch {
        // Ignore network errors during signout
    }

    authToken = '';
    localStorage.removeItem(TOKEN_KEY);
    tasks = [];
    if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
    }
    alertBox.classList.add('hidden');
    showAuthView();
});

// Haversine distance in meters between two coordinates
function getDistance(lat1, lng1, lat2, lng2) {
    const R = 6371000;
    const toRad = (deg) => (deg * Math.PI) / 180;

    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);

    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
        Math.sin(dLng / 2) * Math.sin(dLng / 2);

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(R * c);
}

function showBanner(text) {
    alertBox.textContent = text;
    alertBox.classList.remove('hidden');
}

function sendReminder(task, distance) {
    const placeLabel = task.placeName ? ` (${task.placeName})` : '';
    const message = `You are near your task location${placeLabel}: ${task.title} (${distance}m away)`;

    showBanner(message);

    if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('Memora - Location Alert', {
            body: `${task.title}${placeLabel} (${distance}m away)`
        });
    }
}

async function checkNearbyTasks() {
    if (!userCoords) return;

    for (const task of tasks) {
        if (task.done || task.lat === null || task.lng === null) continue;

        const distance = getDistance(
            userCoords.latitude,
            userCoords.longitude,
            task.lat,
            task.lng
        );

        const limit = task.radius || 200;

        if (distance <= limit && !task.notified) {
            task.notified = true;
            sendReminder(task, distance);
            api(`/api/tasks/${task.id}`, {
                method: 'PATCH',
                body: JSON.stringify({ notified: true })
            }).catch(() => {});
        } else if (distance > limit && task.notified) {
            task.notified = false;
            api(`/api/tasks/${task.id}`, {
                method: 'PATCH',
                body: JSON.stringify({ notified: false })
            }).catch(() => {});
        }
    }
}

function updateNotificationUI() {
    if (!('Notification' in window)) {
        notifDot.className = 'dot err';
        notifStatus.textContent = 'Notifications: Not supported';
        return;
    }

    if (Notification.permission === 'granted') {
        notifDot.className = 'dot ok';
        notifStatus.textContent = 'Notifications: Enabled';
    } else if (Notification.permission === 'denied') {
        notifDot.className = 'dot err';
        notifStatus.textContent = 'Notifications: Blocked by browser';
    } else {
        notifDot.className = 'dot';
        notifStatus.textContent = 'Notifications: Waiting for permission';
    }
}

function startLocationWatch() {
    if (!('geolocation' in navigator)) {
        locDot.className = 'dot err';
        locStatus.textContent = 'Location: Not supported';
        return;
    }

    if (watchId !== null) return;

    locStatus.textContent = 'Location: Detecting...';

    watchId = navigator.geolocation.watchPosition(
        (pos) => {
            userCoords = pos.coords;
            locDot.className = 'dot ok';
            locStatus.textContent = `Location: Active (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)})`;
            checkNearbyTasks();
            renderTasks();
        },
        (err) => {
            locDot.className = 'dot err';
            locStatus.textContent = err.code === 1
                ? 'Location: Permission denied'
                : 'Location: Unavailable';
            watchId = null;
        },
        {
            enableHighAccuracy: true,
            maximumAge: 10000,
            timeout: 15000
        }
    );
}

async function requestPermissions() {
    startLocationWatch();

    if ('Notification' in window && Notification.permission === 'default') {
        try {
            await Notification.requestPermission();
        } catch (err) {
            console.error('Notification permission error:', err);
        }
    }

    updateNotificationUI();
}

async function loadTasks() {
    const data = await api('/api/tasks');
    tasks = data.tasks;
    renderTasks();
}

function updateStats() {
    const total = tasks.length;
    const done = tasks.filter((t) => t.done).length;
    const now = Date.now();
    const overdue = tasks.filter((t) => !t.done && t.dueAt && Date.parse(t.dueAt) < now).length;
    activeCount.textContent = total - done;
    overdueCount.textContent = overdue;
    percentCount.textContent = total ? `${Math.round((done / total) * 100)}%` : '0%';
}

function renderTasks() {
    taskList.innerHTML = '';

    const filtered = tasks.filter((task) => {
        if (currentFilter === 'active' && task.done) return false;
        if (currentFilter === 'done' && !task.done) return false;
        if (searchText) {
            const hay = `${task.title || ''} ${task.note || ''} ${task.placeName || ''}`.toLowerCase();
            if (!hay.includes(searchText)) return false;
        }
        return true;
    });

    if (filtered.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'empty-state';
        empty.textContent = 'No tasks here yet. Click Add New Task to create one!';
        taskList.append(empty);
    } else {
        filtered.forEach((task) => {
            const card = document.createElement('article');
            card.className = 'card';
            if (task.done) card.classList.add('completed');

            let distanceText = '';
            let isNear = false;

            if (task.lat !== null && task.lng !== null) {
                if (userCoords) {
                    const dist = getDistance(
                        userCoords.latitude,
                        userCoords.longitude,
                        task.lat,
                        task.lng
                    );
                    const limit = task.radius || 200;
                    isNear = dist <= limit && !task.done;
                    distanceText = `${dist}m away (radius: ${limit}m)`;
                } else {
                    distanceText = 'Enable location to measure distance';
                }
            }

            if (isNear) card.classList.add('nearby');

            const top = document.createElement('div');
            top.className = 'card-top';

            const tag = document.createElement('span');
            tag.className = 'tag';
            tag.textContent = task.placeName ? `📍 ${task.placeName}` : 'Task';

            const actions = document.createElement('div');
            actions.className = 'card-actions';

            const toggleBtn = document.createElement('button');
            toggleBtn.type = 'button';
            toggleBtn.className = 'icon-btn toggle-btn';
            toggleBtn.textContent = '✓';
            toggleBtn.title = 'Mark as done';
            toggleBtn.addEventListener('click', async () => {
                const res = await api(`/api/tasks/${task.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ done: !task.done })
                });
                task.done = res.task.done;
                renderTasks();
            });

            const deleteBtn = document.createElement('button');
            deleteBtn.type = 'button';
            deleteBtn.className = 'icon-btn delete-btn';
            deleteBtn.textContent = '✕';
            deleteBtn.title = 'Delete task';
            deleteBtn.addEventListener('click', async () => {
                await api(`/api/tasks/${task.id}`, { method: 'DELETE' });
                tasks = tasks.filter((t) => t.id !== task.id);
                renderTasks();
            });

            actions.append(toggleBtn, deleteBtn);
            top.append(tag, actions);
            if (task.fromAdmin) {
                const src = document.createElement("span");
                src.className = "tag";
                src.style.marginLeft = "6px";
                src.style.background = "rgba(124,92,255,.18)";
                src.style.color = "#c7b8ff";
                src.textContent = "from Memora";
                top.insertBefore(src, actions);
            }

            const title = document.createElement('h2');
            title.textContent = task.title;

            const note = document.createElement('p');
            note.textContent = task.note || 'No extra notes';
            if (task.fromAdmin && task.note) {
                const ns = document.createElement("span");
                ns.style.color = "#c7b8ff";
                ns.style.fontSize = "11px";
                ns.style.marginRight = "6px";
                ns.textContent = "from Memora";
                note.prepend(ns);
            }

            card.append(top, title, note);

            if (task.dueAt) {
                const due = document.createElement('div');
                due.className = 'due-meta';
                const dueMs = Date.parse(task.dueAt);
                if (!task.done && dueMs < Date.now()) due.classList.add('overdue');
                due.textContent = `Due: ${new Date(dueMs).toLocaleString()}`;
                card.append(due);
            }

            if (task.lat !== null && task.lng !== null) {
                const meta = document.createElement('div');
                meta.className = 'location-meta';
                meta.textContent = distanceText;
                card.append(meta);
            }

            taskList.append(card);
        });
    }

    totalCount.textContent = tasks.length;
    doneCount.textContent = tasks.filter((t) => t.done).length;
    updateStats();
}

taskForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const title = titleInput.value.trim();
    if (!title) return;

    const latVal = latInput.value.trim();
    const lngVal = lngInput.value.trim();
    const hasCoords = latVal !== '' && lngVal !== '';

    try {
        const data = await api('/api/tasks', {
            method: 'POST',
            body: JSON.stringify({
                title,
                note: noteInput.value.trim(),
                placeName: placeInput.value.trim(),
                lat: hasCoords ? parseFloat(latVal) : null,
                lng: hasCoords ? parseFloat(lngVal) : null,
                radius: parseInt(radiusInput.value, 10) || 200,
                dueAt: dueInput.value ? new Date(dueInput.value).toISOString() : null
            })
        });

        tasks.unshift(data.task);
        taskForm.reset();
        radiusInput.value = 200;
        titleInput.focus();

        checkNearbyTasks();
        renderTasks();
    } catch (err) {
        showBanner(err.message);
    }
});

useMyLocBtn.addEventListener('click', () => {
    if (!('geolocation' in navigator)) {
        showBanner('Geolocation is not supported by your browser');
        return;
    }

    useMyLocBtn.textContent = 'Getting location...';

    navigator.geolocation.getCurrentPosition(
        (pos) => {
            latInput.value = pos.coords.latitude.toFixed(6);
            lngInput.value = pos.coords.longitude.toFixed(6);
            userCoords = pos.coords;
            useMyLocBtn.textContent = 'Use My Current Location';
            startLocationWatch();
        },
        () => {
            useMyLocBtn.textContent = 'Use My Current Location';
            showBanner('Please allow location permission to fill your coordinates');
        },
        { enableHighAccuracy: true }
    );
});

enablePermsBtn.addEventListener('click', requestPermissions);

quickAddBtn.addEventListener('click', () => {
    titleInput.focus();
    titleInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
});

filterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
        filterBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        currentFilter = btn.dataset.filter;
        renderTasks();
    });
});

function exportTasks() {
    const out = tasks.map((t) => ({
        title: t.title,
        note: t.note || '',
        placeName: t.placeName || '',
        lat: t.lat,
        lng: t.lng,
        radius: t.radius || 200,
        done: Boolean(t.done),
        dueAt: t.dueAt || null
    }));
    const blob = new Blob([JSON.stringify({ app: 'memora', version: 1, tasks: out }, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `memora-tasks-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function importTasks(file) {
    let parsed;
    try {
        parsed = JSON.parse(await file.text());
    } catch {
        showBanner('That file is not valid JSON');
        return;
    }
    const list = Array.isArray(parsed) ? parsed : parsed && parsed.tasks;
    if (!Array.isArray(list)) {
        showBanner('No tasks found in that file');
        return;
    }

    let added = 0;
    for (const item of list.slice(0, 50)) {
        const title = String((item && item.title) || '').trim().slice(0, 200);
        if (!title) continue;
        try {
            const data = await api('/api/tasks', {
                method: 'POST',
                body: JSON.stringify({
                    title,
                    note: String(item.note || '').slice(0, 1000),
                    placeName: String(item.placeName || '').slice(0, 200),
                    lat: typeof item.lat === 'number' ? item.lat : null,
                    lng: typeof item.lng === 'number' ? item.lng : null,
                    radius: parseInt(item.radius, 10) || 200,
                    dueAt: item.dueAt || null,
                    silent: true
                })
            });
            let task = data.task;
            if (item.done === true) {
                const res = await api(`/api/tasks/${task.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ done: true })
                });
                task = res.task;
            }
            tasks.unshift(task);
            added += 1;
        } catch {
            // skip a bad item, keep going
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
    renderTasks();
    showBanner(`Imported ${added} task(s)`);
}

document.getElementById('export-btn').addEventListener('click', exportTasks);
document.getElementById('import-btn').addEventListener('click', () => {
    document.getElementById('import-file').click();
});
document.getElementById('import-file').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) await importTasks(file);
    e.target.value = '';
});

function applyTheme(theme) {
    document.body.classList.toggle('light', theme === 'light');
    const btn = document.getElementById('theme-btn');
    if (btn) btn.textContent = theme === 'light' ? 'Dark' : 'Light';
}
applyTheme(localStorage.getItem('memora_theme') || 'dark');
document.getElementById('theme-btn').addEventListener('click', () => {
    const next = document.body.classList.contains('light') ? 'dark' : 'light';
    localStorage.setItem('memora_theme', next);
    applyTheme(next);
});

searchInput.addEventListener('input', () => {
    searchText = searchInput.value.trim().toLowerCase();
    renderTasks();
});

const dueAlerted = new Set();
setInterval(() => {
    if (!currentUser) return;
    const now = Date.now();
    tasks.forEach((task) => {
        if (task.done || !task.dueAt || dueAlerted.has(task.id)) return;
        if (Date.parse(task.dueAt) > now) return;
        dueAlerted.add(task.id);
        showBanner(`Reminder: ${task.title}`);
        if ('Notification' in window && Notification.permission === 'granted') {
            new Notification('Memora - Reminder', { body: task.title });
        }
    });
    updateStats();
}, 30000);

async function init() {
    checkForUpdates();
    checkWebState();
    setInterval(checkWebState, 60000);
    if (webClosedRetry) webClosedRetry.addEventListener('click', () => checkWebState());
    if (usbLogRefresh) usbLogRefresh.addEventListener('click', () => loadUsbAccessLog());

    if (!authToken) {
        showAuthView();
        return;
    }

    showLoadingView();

    try {
        const data = await api('/api/auth/me');
        await loadTasks();
        showAppView(data.user);
        updateNotificationUI();
        requestPermissions();
    } catch {
        authToken = '';
        localStorage.removeItem(TOKEN_KEY);
        showAuthView();
    }
}

init();
