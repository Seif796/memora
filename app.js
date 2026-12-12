const TOKEN_KEY = 'memora_auth_token';
const DEVICE_TOKEN_KEY = 'memora_device_token';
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
// Set by the Windows shell. The desktop app has no in-page update path: a new build is a
// whole new exe, and the shell downloads and swaps it.
const DESKTOP = Boolean(window.memoraDesktop && window.memoraDesktop.isDesktop);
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

// Runs a real request to each server URL and prints exactly what happened, so a phone that
// cannot reach its server says why instead of leaving us guessing.
async function runServerCheck() {
    const out = document.getElementById('server-check-result');
    if (!out) return;
    out.textContent = 'بيفحص…';
    const lines = [];
    lines.push('Page origin: ' + window.location.origin);
    lines.push('Native HTTP: ' + (nativeHttpPlugin() ? 'available (CORS rules do not apply)' : 'not available (WebView fetch only)'));

    for (const base of getServerList()) {
        const url = (base || window.location.origin) + '/api/health';
        const started = Date.now();
        try {
            const res = await attemptRequest(base, '/api/health', {}, {}, 5000);
            let body = '';
            try {
                body = JSON.stringify(await res.json());
            } catch (e) {
                body = '';
            }
            lines.push(url + ' -> HTTP ' + res.status + ' via ' + (lastRequestVia || 'fetch') + ' in ' + (Date.now() - started) + 'ms' + (body ? ' ' + body.slice(0, 120) : ''));
        } catch (err) {
            lines.push(url + ' -> failed in ' + (Date.now() - started) + 'ms: ' + (err && err.name ? err.name + ': ' : '') + (err && err.message ? err.message : err));
            if (err && err.nativeMessage) lines.push('   native HTTP said: ' + err.nativeMessage);
            if (!nativeHttpPlugin()) {
                try {
                    await fetch(url, { mode: 'no-cors', cache: 'no-store' });
                    lines.push('   a no-cors request went through, so the server answered and the browser blocked the response (CORS)');
                } catch (err2) {
                    lines.push('   no-cors also failed: ' + (err2 && err2.message ? err2.message : err2));
                }
            }
        }
    }
    out.textContent = lines.join('\n');
}

// Which server URL the app is really talking to. Shown in the Admin panel so a base URL
// that does not answer is visible instead of being a mystery.
let lastGoodBase = '';
let serverStatus = 'unknown'; // unknown | ok | down

function describeServerTarget() {
    const bases = getServerList().map((b) => b || window.location.origin).filter(Boolean);
    return bases.length ? bases.join(' وبعدها ') : '(no server URL set)';
}

function updateServerIndicator() {
    const box = document.getElementById('server-indicator');
    const text = document.getElementById('server-indicator-text');
    if (!box || !text) return;
    box.classList.remove('ok', 'down');
    if (serverStatus === 'ok') {
        box.classList.add('ok');
        text.textContent = 'متوصل بـ ' + (lastGoodBase || window.location.origin);
    } else if (serverStatus === 'down') {
        box.classList.add('down');
        text.textContent = 'مش قادر أوصل. جرّبت ' + describeServerTarget();
    } else {
        text.textContent = 'بحاول ' + describeServerTarget();
    }
}

updateServerIndicator();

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
const updateBtn = document.getElementById('update-btn');
const updateDot = document.getElementById('update-dot');
const updateModal = document.getElementById('update-modal');
const updateModalTitle = document.getElementById('update-modal-title');
const updateSpinner = document.getElementById('update-spinner');
const updateModalStatus = document.getElementById('update-modal-status');
const updateModalNotes = document.getElementById('update-modal-notes');
const updateProgress = document.getElementById('update-progress');
const updateProgressFill = document.getElementById('update-progress-fill');
const updatePercent = document.getElementById('update-percent');
const updateActionBtn = document.getElementById('update-modal-action');
const updateCloseBtn = document.getElementById('update-modal-close');

const appVersionChip = document.getElementById('app-version-chip');
const statsProgressFill = document.getElementById('stats-progress-fill');
const moreOptionsBtn = document.getElementById('more-options-btn');
const moreOptions = document.getElementById('more-options');
const guestBtn = document.getElementById('guest-btn');
const guestIntro = document.getElementById('guest-intro');
const guestNameForm = document.getElementById('guest-name-form');
const guestNameInput = document.getElementById('guest-name-input');
const guestNameError = document.getElementById('guest-name-error');
const guestNameCancel = document.getElementById('guest-name-cancel');
const guestLimitHint = document.getElementById('guest-limit-hint');
const taskSubmitBtn = document.getElementById('task-submit-btn');
const authOrLine = document.getElementById('auth-or-line');
const authGuestText = document.getElementById('auth-guest-text');
const authTabsContainer = document.querySelector('.auth-tabs');
const authTabs = document.querySelectorAll('.auth-tab');
const authForm = document.getElementById('auth-form');
const authIdentifier = document.getElementById('auth-identifier');
const authUsername = document.getElementById('auth-username');
const authEmail = document.getElementById('auth-email');
const authPhone = document.getElementById('auth-phone');
const authInviteBtn = document.getElementById('auth-invite-btn');
const inviteForm = document.getElementById('invite-form');
const inviteCode = document.getElementById('invite-code');
const inviteError = document.getElementById('invite-error');
const inviteSubmitBtn = document.getElementById('invite-submit-btn');
const inviteBtnLabel = inviteSubmitBtn ? inviteSubmitBtn.querySelector('.btn-label') : null;
const inviteSpinner = inviteSubmitBtn ? inviteSubmitBtn.querySelector('.spinner') : null;
const inviteBackBtn = document.getElementById('invite-back-btn');
const authPassword = document.getElementById('auth-password');
const authError = document.getElementById('auth-error');
const authSubmitBtn = document.getElementById('auth-submit-btn');
const authBtnLabel = authSubmitBtn.querySelector('.btn-label');
const authSpinner = authSubmitBtn.querySelector('.spinner');
const otpForm = document.getElementById('otp-form');
const otpInfo = document.getElementById('otp-info');
const authOtp = document.getElementById('auth-otp');
const otpError = document.getElementById('otp-error');
const authRetryRow = document.getElementById('auth-retry-row');
const authRetryBtn = document.getElementById('auth-retry-btn');
const otpRetryRow = document.getElementById('otp-retry-row');
const otpRetryBtn = document.getElementById('otp-retry-btn');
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

// Accounts live on the server, never on the phone. If the server cannot be reached these
// calls fail with a clear message instead of quietly creating a local account that the
// Telegram bot and the admin panel can never see.
const AUTH_ONLY_PATHS = ['/api/auth/signup', '/api/auth/login', '/api/auth/invite', '/api/auth/verify-otp', '/api/auth/me', '/api/auth/signout'];

function isAuthPath(path) {
    return AUTH_ONLY_PATHS.indexOf(String(path)) > -1;
}

function serverUnreachableMessage() {
    const bases = getServerList().filter(Boolean);
    const where = bases.length ? bases.join(' or ') : '(no server URL set)';
    return 'مش قادر أوصل للسيرفر. اتأكد إن السيرفر شغال على الموبايل.\n(Server: ' + where + ')';
}

// No request may hang forever: every call gets a hard budget, so a server that is off or
// unreachable fails in seconds with a visible message instead of an endless spinner.
const API_TIMEOUT_MS = 10000;
// Each server URL gets its own ceiling inside that budget, so a dead first URL cannot eat
// the whole budget and leave the backup URL untried.
const API_ATTEMPT_TIMEOUT_MS = 5000;

function serverDownError() {
    const err = new Error(serverUnreachableMessage());
    err.offline = true;
    return err;
}

// The WebView enforces CORS and mixed-content rules on fetch, so a server that answers in a
// browser can still refuse the app. When fetch is refused that way, ask the same URL through
// Capacitor's native HTTP layer, which is not subject to those rules.
let lastRequestVia = '';
let lastNativeError = '';

function nativeHttpPlugin() {
    const cap = window.Capacitor;
    if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) return null;
    const plugins = cap.Plugins || {};
    const plugin = plugins.CapacitorHttp;
    return plugin && typeof plugin.request === 'function' ? plugin : null;
}

function isNetworkError(err) {
    if (!err) return true;
    const name = String(err.name || '');
    const msg = String(err.message || '');
    return name === 'AbortError' || name === 'TypeError' || /failed to fetch|networkerror|network request failed|load failed/i.test(msg);
}

async function fetchWithTimeout(url, options, headers, attemptMs) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    // A missing or nonsense budget must not turn into a zero-millisecond timer that aborts
    // the request before it is even sent.
    const budget = Number(attemptMs) > 0 ? Number(attemptMs) : 8000;
    const timer = controller ? setTimeout(() => controller.abort(), budget) : null;
    try {
        return await fetch(url, { ...options, headers, signal: controller ? controller.signal : options.signal });
    } finally {
        if (timer) clearTimeout(timer);
    }
}

async function nativeRequest(url, options, headers, attemptMs) {
    const plugin = nativeHttpPlugin();
    if (!plugin) throw new Error('Failed to fetch');
    const method = String(options.method || 'GET').toUpperCase();
    let data;
    if (options.body) {
        try {
            data = JSON.parse(options.body);
        } catch (e) {
            data = options.body;
        }
    }
    const res = await plugin.request({
        url,
        method,
        headers,
        data,
        connectTimeout: attemptMs,
        readTimeout: attemptMs
    });
    let body = res ? res.data : null;
    if (typeof body === 'string' && body.trim()) {
        try {
            body = JSON.parse(body);
        } catch (e) {
            body = null;
        }
    }
    const status = Number((res && res.status) || 0);
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: () => 'application/json' },
        json: async () => body
    };
}

async function attemptRequest(base, path, options, headers, attemptMs) {
    const url = `${base}${path}`;
    try {
        const res = await fetchWithTimeout(url, options, headers, attemptMs);
        lastRequestVia = 'fetch';
        return res;
    } catch (err) {
        if (!isNetworkError(err) || !nativeHttpPlugin()) throw err;
        try {
            const res = await nativeRequest(url, options, headers, attemptMs);
            lastRequestVia = 'native';
            return res;
        } catch (nativeErr) {
            lastNativeError = String((nativeErr && nativeErr.message) || nativeErr);
            const wrapped = new Error('Failed to fetch');
            wrapped.nativeMessage = lastNativeError;
            throw wrapped;
        }
    }
}

// Guest mode: no account, no server. Everything stays in this phone's storage.
let guestMode = false;
const GUEST_TASKS_KEY = 'memora_guest_tasks';
// A guest gets two tasks, and deleting one does not hand the slot back: the count is how
// many he has ever added on this phone, not how many are on the screen.
const GUEST_CREATED_KEY = 'memora_guest_created';
const GUEST_TASK_LIMIT = 2;
const SIGNED_OUT_KEY = 'memora_signed_out';

function guestTasks() {
    try {
        const list = JSON.parse(localStorage.getItem(GUEST_TASKS_KEY) || '[]');
        return Array.isArray(list) ? list : [];
    } catch {
        return [];
    }
}

function saveGuestTasks(list) {
    localStorage.setItem(GUEST_TASKS_KEY, JSON.stringify(list));
}

function guestCreatedCount() {
    try {
        const raw = localStorage.getItem(GUEST_CREATED_KEY);
        if (raw !== null) return Math.max(0, parseInt(raw, 10) || 0);
        // First run after this build: the tasks already on the phone count as his two.
        return guestTasks().length;
    } catch (e) { return 0; }
}

function guestSlotsLeft() {
    return Math.max(0, GUEST_TASK_LIMIT - guestCreatedCount());
}

function setGuestCreatedCount(n) {
    try { localStorage.setItem(GUEST_CREATED_KEY, String(Math.max(0, n))); } catch (e) {}
}

function updateGuestLimitHint() {
    if (!guestLimitHint) return;
    if (!guestMode) {
        guestLimitHint.classList.add('hidden');
        if (taskSubmitBtn) taskSubmitBtn.disabled = false;
        return;
    }
    const left = guestSlotsLeft();
    guestLimitHint.classList.remove('hidden');
    if (left > 0) {
        guestLimitHint.textContent = `فاضل لك ${left} من ${GUEST_TASK_LIMIT} مهام في وضع الضيف.`;
        if (taskSubmitBtn) taskSubmitBtn.disabled = false;
    } else {
        guestLimitHint.textContent = `خلصت مهمتين الضيف. سجّل دخول عشان تضيف من غير حدود — المهمتين مش بيرجعوا لو مسحت واحدة.`;
        if (taskSubmitBtn) taskSubmitBtn.disabled = true;
    }
}

function guestApi(path, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    const body = options.body ? JSON.parse(options.body) : {};

    if (path === '/api/auth/me') {
        return { user: { id: 'guest', username: guestName() || 'ضيف', role: 'guest' } };
    }

    if (path === '/api/tasks' && method === 'GET') {
        return { tasks: guestTasks() };
    }

    if (path === '/api/tasks' && method === 'POST') {
        if (guestSlotsLeft() <= 0) {
            const limitErr = new Error('الضيف ليه مهمتين بس. سجّل دخول عشان تضيف من غير حدود.');
            limitErr.guestLimit = true;
            throw limitErr;
        }
        const task = {
            id: Date.now(),
            title: String(body.title || '').trim().slice(0, 200),
            note: String(body.note || '').slice(0, 1000),
            placeName: String(body.placeName || '').slice(0, 200),
            lat: typeof body.lat === 'number' ? body.lat : null,
            lng: typeof body.lng === 'number' ? body.lng : null,
            radius: parseInt(body.radius, 10) || 200,
            dueAt: body.dueAt || null,
            done: false,
            notified: false,
            createdAt: new Date().toISOString()
        };
        const usedBefore = guestCreatedCount();
        const list = guestTasks();
        list.unshift(task);
        saveGuestTasks(list);
        setGuestCreatedCount(usedBefore + 1);
        return { task };
    }

    const one = /^\/api\/tasks\/([^/]+)$/.exec(path);
    if (one) {
        const list = guestTasks();
        const index = list.findIndex((t) => String(t.id) === String(one[1]));
        if (index === -1) throw new Error('المهمة دي مش موجودة خلاص');
        if (method === 'PATCH') {
            Object.assign(list[index], body);
            saveGuestTasks(list);
            return { task: list[index] };
        }
        if (method === 'DELETE') {
            list.splice(index, 1);
            saveGuestTasks(list);
            return { ok: true };
        }
    }

    // Anything else has no meaning without an account.
    return {};
}

// The token this device was handed when it signed in. The server asks for it before it
// signs a device in on a bound address, so being on the same Wi-Fi is not enough.
function readDeviceToken() {
    try { return String(localStorage.getItem(DEVICE_TOKEN_KEY) || ''); } catch (e) { return ''; }
}
function rememberDeviceToken(data) {
    if (!data || !data.deviceToken) return;
    try { localStorage.setItem(DEVICE_TOKEN_KEY, String(data.deviceToken)); } catch (e) {}
}

async function api(path, options = {}) {
    if (guestMode) return guestApi(path, options);
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (authToken) {
        headers.Authorization = `Bearer ${authToken}`;
    }
    const deviceToken = readDeviceToken();
    if (deviceToken) {
        headers['x-device-token'] = deviceToken;
    }

    const isFileProtocol = window.location.protocol === 'file:';
    let networkFailed = false;
    if (!isFileProtocol) {
        const deadline = Date.now() + API_TIMEOUT_MS;
        for (const base of getServerList()) {
            const remaining = deadline - Date.now();
            if (remaining <= 0) {
                networkFailed = true;
                break;
            }
            const attemptMs = Math.min(API_ATTEMPT_TIMEOUT_MS, remaining);
            try {
                const res = await attemptRequest(base, path, options, headers, attemptMs);
                lastGoodBase = base || window.location.origin;
                serverStatus = 'ok';
                updateServerIndicator();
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
                        throw new Error(data.error || 'محاولات كتير غلط! هعمل إعادة تحميل…');
                    }
                    if (!res.ok) {
                        throw new Error(data.error || 'الطلب فشل');
                    }
                    return data;
                }
            } catch (err) {
                const aborted = err && (err.name === 'AbortError' || /abort/i.test(err.message || ''));
                if (err && err.message && err.message !== 'Failed to fetch' && !aborted) {
                    throw err;
                }
                // Network failure or timeout: try the next server, then fall back below.
                networkFailed = true;
            }
        }
    }

    if (networkFailed) {
        serverStatus = 'down';
        updateServerIndicator();
    }

    if (networkFailed && (isAuthPath(path) || authToken)) {
        // Signed in on the server, so local storage is not a stand-in for it: say the
        // server is unreachable instead of quietly showing empty or stale data.
        throw serverDownError();
    }

    const out = await localApi(path, options);
    if (networkFailed && out && typeof out === 'object') out.__offline = true;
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
            throw new Error('اكتب اسم مستخدم وإيميل وباسورد صح (الباسورد ١٠ حروف على الأقل)');
        }
        if (users.some((u) => u.email === email)) {
            throw new Error('الإيميل ده متسجل قبل كده');
        }
        if (users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
            throw new Error('اسم المستخدم ده محجوز');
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
            throw new Error('الإيميل أو اسم المستخدم أو الباسورد غلط');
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
            throw new Error('الكود غلط');
        }
        const user = users.find((u) => u.id === entry.userId);
        if (!user) throw new Error('مفيش حساب بالبيانات دي');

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
    if (!currentUser) throw new Error('سجّل دخول الأول');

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
        if (!task) throw new Error('المهمة مش موجودة');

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

    throw new Error('مش موجود');
}

function setAuthLoading(isLoading) {
    authSubmitBtn.disabled = isLoading;
    authSpinner.classList.toggle('hidden', !isLoading);
    if (isLoading) {
        authBtnLabel.textContent = authMode === 'signup' ? 'بنعمل الحساب…' : 'بندخّلك…';
    } else {
        authBtnLabel.textContent = authMode === 'signup' ? 'حساب جديد' : 'دخول';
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

        showInviteForm(false);

        authPassword.autocomplete = isSignup ? 'new-password' : 'current-password';
        authBtnLabel.textContent = isSignup ? 'حساب جديد' : 'دخول';
        authError.classList.add('hidden');
    });
});

let loadingWatchdog = null;
const LOADING_WATCHDOG_MS = 20000;

function markSignedIn() {
    guestMode = false;
    localStorage.removeItem(SIGNED_OUT_KEY);
    if (signoutBtn) signoutBtn.textContent = 'خروج';
}

const GUEST_NAME_KEY = 'memora_guest_name';

function guestName() {
    try { return String(localStorage.getItem(GUEST_NAME_KEY) || '').trim(); } catch (e) { return ''; }
}

function continueAsGuest(name) {
    guestMode = true;
    tasks = guestTasks();
    const who = String(name || guestName() || '').trim() || 'ضيف';
    showAppView({ id: 'guest', username: who, role: 'guest' });
    if (signoutBtn) signoutBtn.textContent = 'دخول';
    renderTasks();
    updateStats();
    updateGuestLimitHint();
    requestPermissions();
    showBanner('إنت بتتفرّج كضيف يا ' + who + '. مهامك بتفضل على الموبايل ده.');
}

// "كمّل كضيف" asks for a name first, and then he is straight in: no sign-in wall.
function openGuestName() {
    if (guestIntro) guestIntro.classList.add('hidden');
    if (authOrLine) authOrLine.classList.add('hidden');
    if (guestNameForm) guestNameForm.classList.remove('hidden');
    if (guestNameError) guestNameError.classList.add('hidden');
    if (guestNameInput) {
        guestNameInput.value = guestName();
        setTimeout(() => { try { guestNameInput.focus(); } catch (e) {} }, 60);
    }
}

function closeGuestName() {
    if (guestNameForm) guestNameForm.classList.add('hidden');
    if (guestIntro) guestIntro.classList.remove('hidden');
    if (authOrLine) authOrLine.classList.remove('hidden');
}

function submitGuestName() {
    const typed = guestNameInput ? String(guestNameInput.value || '').trim() : '';
    if (!typed) {
        if (guestNameError) {
            guestNameError.textContent = 'اكتب اسمك الأول.';
            guestNameError.classList.remove('hidden');
        }
        return;
    }
    try { localStorage.setItem(GUEST_NAME_KEY, typed.slice(0, 24)); } catch (e) {}
    closeGuestName();
    continueAsGuest(typed);
}

function showAuthView() {
    clearTimeout(loadingWatchdog);
    loadingView.classList.add('hidden');
    authView.classList.remove('hidden');
    appView.classList.add('hidden');
    userBar.classList.add('hidden');
}

// A spinner must never be the last thing he sees: if the app is still on the loading
// screen after this long, fall back to the login form with a clear message.
function showLoadingView() {
    authView.classList.add('hidden');
    appView.classList.add('hidden');
    loadingView.classList.remove('hidden');
    clearTimeout(loadingWatchdog);
    loadingWatchdog = setTimeout(() => {
        if (!loadingView.classList.contains('hidden')) {
            showAuthView();
            authError.textContent = serverUnreachableMessage();
            authError.classList.remove('hidden');
            authRetryRow.classList.remove('hidden');
        }
    }, LOADING_WATCHDOG_MS);
}

function showAppView(user) {
    clearTimeout(loadingWatchdog);
    currentUser = user;
    loadingView.classList.add('hidden');
    authView.classList.add('hidden');
    appView.classList.remove('hidden');
    userBar.classList.remove('hidden');
    userGreeting.innerHTML = '';
    const bdi = document.createElement('bdi');
    bdi.textContent = user.username;
    userGreeting.append('إزيك يا ', bdi);
    if (user.role === 'admin') {
        const badge = document.createElement('span');
        badge.className = 'admin-badge';
        badge.textContent = 'أدمن';
        badge.title = 'الحساب ده يقدر يفتح لوحة التحكم';
        userGreeting.append(' ', badge);
    }
    if (adminToggleBtn) adminToggleBtn.classList.toggle('hidden', user.role !== 'admin');
    adminPanel.classList.add('hidden');
    if (user.role === 'admin' && /[?&]panel=1/.test(location.search)) { adminPanel.classList.remove('hidden'); loadAdminOverview(); runServerCheck(); }
}

// Two different things can be out of date, and they are fixed in different ways:
//   1. the files the Termux server runs (server.js, index.html, app.js, index.css...) -
//      /api/update/apply downloads them from GitHub and restarts the server.
//   2. the app itself - the APK carries its own copy of this page, so a new APK has to
//      be downloaded and installed by Android. Nothing inside the page can install it.
const APP_VERSION = String(window.MEMORA_APP_VERSION || '').trim();
if (appVersionChip && APP_VERSION) appVersionChip.textContent = `v${APP_VERSION}`;

// A new build marks itself on the logo: the pill carries the version, one tap clears it, and
// the next version brings it back because what is stored is the version he dismissed.
const NEW_BUILD_BADGE_KEY = 'memora_new_badge_seen';
(function initNewBuildBadge() {
    const badge = document.getElementById('new-build-badge');
    const label = document.getElementById('new-build-badge-text');
    if (!badge || !APP_VERSION) return;
    if (label) label.textContent = APP_VERSION;
    let seen = '';
    try { seen = String(localStorage.getItem(NEW_BUILD_BADGE_KEY) || ''); } catch (err) {}
    if (seen === APP_VERSION) { badge.classList.add('hidden'); return; }
    badge.classList.remove('hidden');
    badge.addEventListener('click', () => {
        try { localStorage.setItem(NEW_BUILD_BADGE_KEY, APP_VERSION); } catch (err) {}
        badge.classList.add('hidden');
    });
})();
if (appVersionChip && APP_VERSION) appVersionChip.textContent = `v${APP_VERSION}`;

// A logo the owner set from the Telegram panel lives on the server. If there is one, use it;
// if not, the one packed inside the app stays.
(function () {
    const logo = document.getElementById('brand-logo');
    if (!logo) return;
    const base = (localStorage.getItem(API_URL_KEY) || '').replace(/\/+$/, '');
    if (!base) return;
    const probe = new Image();
    probe.onload = () => { logo.src = probe.src; logo.classList.remove('hidden'); };
    probe.onerror = () => {};
    probe.src = `${base}/api/branding/logo.png?t=${Date.now()}`;
})();

// The background update check lives in the APK, not in this page. Tell the native side which
// version is running (after an in-app update that is newer than the APK) and remember
// whether this build can check in the background at all.
let backgroundCheck = null;
function nativeMemoraInstall() {
    try {
        const Cap = window.Capacitor;
        if (!Cap || typeof Cap.isNativePlatform !== 'function' || !Cap.isNativePlatform()) return null;
        if (Cap.Plugins && Cap.Plugins.MemoraInstall) return Cap.Plugins.MemoraInstall;
        if (typeof Cap.registerPlugin === 'function') return Cap.registerPlugin('MemoraInstall');
    } catch (e) {}
    return null;
}
function hasBackgroundCheck() {
    if (backgroundCheck !== null) return Promise.resolve(backgroundCheck);
    const plugin = nativeMemoraInstall();
    if (!plugin) { backgroundCheck = false; return Promise.resolve(false); }
    try { if (APP_VERSION && typeof plugin.setCurrentVersion === 'function') plugin.setCurrentVersion({ version: APP_VERSION }).catch(() => {}); } catch (e) {}
    if (typeof plugin.hasBackgroundCheck !== 'function') { backgroundCheck = false; return Promise.resolve(false); }
    return Promise.resolve(plugin.hasBackgroundCheck()).then((res) => {
        backgroundCheck = Boolean(res && res.enabled);
        return backgroundCheck;
    }, () => { backgroundCheck = false; return false; });
}
if (systemVersionBadge && APP_VERSION) systemVersionBadge.textContent = `v${APP_VERSION}`;
// A page that arrived through an in-app update can be newer than the APK underneath it, and
// the background check lives in the APK. Say it once instead of letting him believe the
// notification is on when it is not.
if (nativeMemoraInstall()) {
    hasBackgroundCheck().then((enabled) => {
        if (enabled) return;
        try {
            showBanner('الإشعارات في الخلفية محتاجة تسطيب الـ APK مرة واحدة. نزّله من تيليجرام.');
        } catch (e) {}
    });
}
const appUpdateLine = document.getElementById('app-update-line');
const appUpdateBtn = document.getElementById('app-update-btn');

function nativeInstaller() {
    try {
        const Cap = window.Capacitor;
        if (!Cap) return null;
        if (Cap.Plugins && Cap.Plugins.MemoraInstall) return Cap.Plugins.MemoraInstall;
        if (typeof Cap.registerPlugin === 'function') return Cap.registerPlugin('MemoraInstall');
    } catch (e) {}
    return null;
}

function versionIsNewer(remote, local) {
    const r = String(remote || '0').split('.');
    const l = String(local || '0').split('.');
    const len = Math.max(r.length, l.length);
    for (let i = 0; i < len; i++) {
        const a = Number(r[i]) || 0;
        const b = Number(l[i]) || 0;
        if (a > b) return true;
        if (a < b) return false;
    }
    return false;
}

// ---- update flow -----------------------------------------------------------
// One visible control for everybody: the تحديث pill next to the version chip. It opens a
// centred dialog, checks the phone's server, and when there is a newer APK it downloads it
// with a real progress bar and hands it to Android's installer.
const UPDATE_RECHECK_MS = 15000; // the server lives on this phone, so a poll is almost free
// GitHub is the primary source: the app asks it directly, so an update lands even with the
// phone's server switched off. Unauthenticated GitHub allows 60 requests an hour per address,
// so the release list is only re-read every five minutes (or when he taps the pill).
const GITHUB_REPO = 'Seif796/memora';
const GITHUB_API = `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=30`;
const GITHUB_RECHECK_MS = 5 * 60 * 1000;
let latestApk = null;
let updateCheckBusy = false;
let updateAction = 'none';        // install | permission | server | none
let installEventsWired = false;
let lastUpdateState = { appBehind: false, serverBehind: false, latestVersion: '', notes: '', source: '' };
let lastGithubApk = null;
let githubCheckedAt = 0;
let githubAnswered = false;
const SNOOZE_KEY = 'memora_update_snooze';
const SNOOZE_MS = 6 * 60 * 60 * 1000; // "استنى" hides the dot for six hours, not the update

function readSnooze() {
    try {
        const raw = JSON.parse(localStorage.getItem(SNOOZE_KEY) || 'null');
        if (raw && raw.version && Number(raw.until) > Date.now()) return raw;
    } catch (e) {}
    return null;
}

function writeSnooze(version) {
    try {
        localStorage.setItem(SNOOZE_KEY, JSON.stringify({ version: String(version || ''), until: Date.now() + SNOOZE_MS }));
    } catch (e) {}
}

function clearSnooze() {
    try { localStorage.removeItem(SNOOZE_KEY); } catch (e) {}
}

function setUpdateDot(on) {
    if (!updateDot) return;
    updateDot.classList.toggle('hidden', !on);
}

// The pill itself turns green the moment an app update exists, so it is obvious before
// he opens anything.
function setUpdatePill(green) {
    if (!updateBtn) return;
    updateBtn.classList.toggle('has-update', Boolean(green));
    updateBtn.title = green ? 'فيه تحديث متاح — اضغط' : 'دور على تحديث';
}

// One tap runs both halves of an update, so the card needs to know a run is in flight and
// needs to be able to wait for the phone's server to come back after it restarts.
let updateBusy = false;
const updatePause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function setUpdateStatus(text, isError) {
    if (!updateModalStatus) return;
    updateModalStatus.textContent = text || '';
    updateModalStatus.classList.toggle('error', Boolean(isError));
}

function showProgressBar(on) {
    if (updateProgress) updateProgress.classList.toggle('hidden', !on);
    if (updatePercent) updatePercent.classList.toggle('hidden', !on);
}

function setProgress(percent) {
    const value = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
    if (updateProgressFill) updateProgressFill.style.width = value + '%';
    if (updatePercent) updatePercent.textContent = value + '%';
}

function openUpdateModal() {
    if (!updateModal) return;
    updateModal.classList.remove('hidden');
    if (updateSpinner) updateSpinner.classList.remove('hidden');
    if (updateModalTitle) updateModalTitle.textContent = 'التحديثات';
    if (updateModalNotes) { updateModalNotes.textContent = ''; updateModalNotes.classList.add('hidden'); }
    if (updateActionBtn) { updateActionBtn.classList.add('hidden'); updateActionBtn.disabled = true; }
    updateAction = 'none';
    showProgressBar(false);
    setProgress(0);
    setUpdateStatus('بيدور على تحديثات…');
}

function closeUpdateModal() {
    if (updateModal) updateModal.classList.add('hidden');
}

function showUpdateBanner(state) {
    if (!updateBanner) return;
    if (!state || !state.serverBehind) {
        updateBanner.classList.add('hidden');
        return;
    }
    updateTitle.textContent = `New Update Available: v${state.latestVersion}`;
    updateNotes.textContent = state.notes || 'فيه نسخة جديدة من ميمورا جاهزة.';
    applyUpdateBtn.classList.remove('hidden');
    applyUpdateBtn.disabled = false;
    applyUpdateBtn.textContent = 'حدّث دلوقتي';
    if (appUpdateBtn) appUpdateBtn.classList.add('hidden');
    if (appUpdateLine) appUpdateLine.classList.add('hidden');
    updateBanner.classList.remove('hidden');
}

// Same idea as fetchWithTimeout above, for the plain GETs that carry their own headers.
// It used to be called fetchWithTimeout too, which shadowed the one api() relies on: every
// api() call then ran with no headers and a zero-millisecond abort, so the phone only ever
// worked through the native fallback and a button could sit there doing nothing.
async function fetchWithTimeoutMs(url, options, ms) {
    const controller = new AbortController();
    const budget = Number(ms) > 0 ? Number(ms) : 8000;
    const timer = setTimeout(() => controller.abort(), budget);
    try {
        return await fetch(url, Object.assign({}, options, { signal: controller.signal }));
    } finally {
        clearTimeout(timer);
    }
}

async function fetchJson(path, ms) {
    const headers = authToken ? { Authorization: `Bearer ${authToken}` } : {};
    const res = await fetchWithTimeoutMs(`${API_BASE}${path}`, { headers }, ms || 8000);
    if (!res || !res.ok) return null;
    return res.json();
}

function normalizeVersion(value) {
    const raw = String(value || '').replace(/^v/i, '').trim();
    if (!/^\d+(\.\d+){0,2}$/.test(raw)) return '';
    const parts = raw.split('.');
    while (parts.length < 3) parts.push('0');
    return parts.slice(0, 3).join('.');
}

// Newest APK asset across the repo's releases. Nothing about this touches his server.
// The files that make up the interface. They are fetched straight from the repo at the
// release's tag, which GitHub serves with CORS open, so the page can replace itself.
const WEB_FILES = ['index.html', 'app.js', 'index.css'];
const RAW_BASE = 'https://raw.githubusercontent.com/Seif796/memora';

async function githubLatestApk() {
    const res = await fetchWithTimeoutMs(GITHUB_API, {
        headers: { Accept: 'application/vnd.github+json' }
    }, 9000);
    if (!res || !res.ok) return { ok: false, best: null };
    const list = await res.json();
    if (!Array.isArray(list)) return { ok: false, best: null };
    const canOta = !!(window.MemoraOta && typeof window.MemoraOta.install === 'function');
    let best = null;
    for (const release of list) {
        if (!release || release.draft || release.prerelease) continue;
        const tag = String(release.tag_name || '');
        const tagVersion = normalizeVersion((/^v?(\d+\.\d+\.\d+)$/i.exec(tag) || [])[1] || '');
        let apk = null;
        for (const asset of (release.assets || [])) {
            const name = String(asset.name || '');
            // A release asset only counts when its file name is exactly Memora-x.y.z.apk.
            // The repo's Actions workflow publishes "Memora-<run number>.apk", so its builds
            // can never be mistaken for a version and can never outrank a real release.
            const canonical = /^memora-(\d+\.\d+\.\d+)\.apk$/i.exec(name);
            if (!canonical) continue;
            const version = normalizeVersion(canonical[1]);
            if (!version) continue;
            const digest = String(asset.digest || '');
            if (!apk || versionIsNewer(version, apk.version)) {
                apk = {
                    version,
                    url: asset.browser_download_url,
                    fileName: name,
                    size: asset.size || 0,
                    sha256: digest.startsWith('sha256:') ? digest.slice(7) : '',
                    notes: String(release.body || release.name || '').slice(0, 600),
                    source: 'github',
                    kind: 'apk'
                };
            }
        }
        const version = tagVersion || (apk && apk.version) || '';
        if (!version) continue;
        // An interface update needs no installer: the new files are fetched from the tag
        // itself and swapped in. A build without the in-app update engine takes the APK.
        const candidate = canOta
            ? {
                version,
                tag,
                url: `${RAW_BASE}/${tag}/`,
                fileName: `Memora-web-${version}.json`,
                size: 0,
                sha256: '',
                notes: String(release.body || release.name || '').slice(0, 600),
                source: 'github',
                kind: 'ota',
                apkUrl: apk ? apk.url : '',
                apkFile: apk ? apk.fileName : ''
            }
            : apk;
        if (!candidate) continue;
        if (!best || versionIsNewer(candidate.version, best.version)) best = candidate;
    }
    return { ok: true, best };
}

// Look for an update. GitHub first, because that works with the phone's server off; the
// server is only a fallback for an APK it happens to be holding. Quiet by default: it just
// lights the dot on the pill.
async function checkForUpdates(options) {
    if (updateCheckBusy) return lastUpdateState;
    updateCheckBusy = true;
    const force = Boolean(options && options.force);
    if (DESKTOP) {
        try {
            const info = await window.memoraDesktop.check();
            const newer = Boolean(info && info.latestVersion && APP_VERSION && versionIsNewer(info.latestVersion, APP_VERSION));
            latestApk = newer
                ? { version: info.latestVersion, kind: 'desktop', source: 'server', notes: String(info.notes || ''), size: 0, url: '' }
                : null;
            lastUpdateState = {
                appBehind: newer,
                serverBehind: false,
                latestVersion: newer ? info.latestVersion : (info && info.latestVersion) || '',
                notes: latestApk ? latestApk.notes : '',
                source: 'server'
            };
            setUpdatePill(newer);
            setUpdateDot(false);
            showUpdateBanner(lastUpdateState);
            return lastUpdateState;
        } catch (err) {
            lastUpdateState = { appBehind: false, serverBehind: false, latestVersion: '', notes: '', source: '' };
            return lastUpdateState;
        } finally {
            updateCheckBusy = false;
        }
    }
    try {
        let github = lastGithubApk;
        if (force || !githubCheckedAt || (Date.now() - githubCheckedAt > GITHUB_RECHECK_MS)) {
            try {
                const fresh = await githubLatestApk();
                if (fresh && fresh.ok) {
                    githubAnswered = true;
                    github = fresh.best;
                }
            } catch (err) {
                // Offline, or GitHub is unreachable: keep whatever we knew before.
            }
            lastGithubApk = github;
            githubCheckedAt = Date.now();
        }

        const candidates = [];
        if (github && APP_VERSION && versionIsNewer(github.version, APP_VERSION)) {
            candidates.push(github);
        }

        // Fallback: an APK sitting on the phone's own server.
        let server = null;
        try {
            const appInfo = (await fetchJson('/api/app/latest', 4000)) || {};
            if (appInfo && appInfo.ok && appInfo.latestVersion) {
                const serverFile = String(appInfo.fileName || '');
                const canonical = /^memora-(\d+\.\d+\.\d+)\.apk$/i.exec(serverFile);
                if (canonical) {
                    server = {
                        version: normalizeVersion(canonical[1]),
                        url: appInfo.url || '',
                        fileName: serverFile,
                        size: appInfo.size || 0,
                        sha256: appInfo.sha256 || '',
                        notes: String(appInfo.notes || ''),
                        source: 'server',
                        kind: 'apk'
                    };
                }
            }
        } catch (err) {}
        // GitHub is the source of truth once it answers. The phone's folder can hold an old
        // file someone left there, and that must never beat a real release.
        if (!githubAnswered && server && APP_VERSION && versionIsNewer(server.version, APP_VERSION)) {
            candidates.push(server);
        }

        candidates.sort((a, b) => (versionIsNewer(a.version, b.version) ? -1 : 1));
        latestApk = candidates[0] || null;

        let serverBehind = false;
        let serverNotes = '';
        let serverLatest = '';
        try {
            const info = (await fetchJson('/api/update/check', 4000)) || {};
            serverLatest = String(info.latestVersion || '');
            serverNotes = String(info.notes || '');
        } catch (err) {}

        // The server's own half is judged by what the server says it is running, not by
        // /api/update/check's answer: that endpoint reports "no update" whenever the newest
        // thing it found was an APK on the phone, which is how a 2.7.1 app sitting on a 2.6.16
        // server was told "you are up to date" while the server files were many versions old.
        let serverRunning = '';
        try {
            const health = (await fetchJson('/api/health', 4000)) || {};
            serverRunning = normalizeVersion(health.version);
        } catch (err) {}
        const published = [normalizeVersion(serverLatest), latestApk ? normalizeVersion(latestApk.version) : '']
            .filter(Boolean)
            .sort((a, b) => (versionIsNewer(a, b) ? -1 : 1))[0] || '';
        if (serverRunning && published) {
            serverBehind = versionIsNewer(published, serverRunning);
            if (serverBehind) serverLatest = published;
        }

        // GitHub limits the app to 60 calls an hour per address, and when it refuses the
        // interface half used to vanish silently: the card said "you are up to date" while the
        // app was a version behind. The server already knows the published version, and every
        // published version has its tag, so build the same candidate from there.
        const serverVersion = normalizeVersion(serverLatest);
        if (!latestApk && serverVersion && APP_VERSION && versionIsNewer(serverVersion, APP_VERSION)) {
            latestApk = {
                version: serverVersion,
                tag: `v${serverVersion}`,
                url: `${RAW_BASE}/v${serverVersion}/`,
                fileName: `Memora-web-${serverVersion}.json`,
                size: 0,
                sha256: '',
                notes: serverNotes,
                source: 'server',
                kind: 'ota'
            };
        }

        lastUpdateState = {
            appBehind: Boolean(latestApk),
            serverBehind,
            latestVersion: latestApk ? latestApk.version : serverLatest,
            notes: latestApk ? String(latestApk.notes || serverNotes || '') : serverNotes,
            source: latestApk ? latestApk.source : '',
            serverVersion: serverRunning
        };
        const snooze = readSnooze();
        const snoozed = Boolean(snooze && latestApk && snooze.version === latestApk.version);
        const appReady = Boolean(lastUpdateState.appBehind) && !snoozed;
        setUpdatePill(appReady);
        setUpdateDot(serverBehind && !appReady);
        showUpdateBanner(lastUpdateState);
        return lastUpdateState;
    } catch (err) {
        return lastUpdateState;
    } finally {
        updateCheckBusy = false;
    }
}

function renderUpdateDialog(state) {
    if (updateSpinner) updateSpinner.classList.add('hidden');
    const bundleBehind = Boolean(state && state.appBehind);
    const serverBehind = Boolean(state && state.serverBehind);
    const desktopOnly = bundleBehind && latestApk && latestApk.kind === 'desktop';
    // One card, one button, both halves. He should never meet a second «update the server»
    // step: the same tap updates the server's files, pulls the interface and reopens the app.
    if (!desktopOnly && (bundleBehind || serverBehind)) {
        const version = String((state && state.latestVersion) || '').trim();
        if (updateModalTitle) updateModalTitle.textContent = version ? `فيه تحديث جديد v${version}` : 'فيه تحديث جديد';
        const halves = [];
        if (serverBehind) halves.push('ملفات السيرفر');
        if (bundleBehind) halves.push('الواجهة');
        setUpdateStatus(`دوسة واحدة: بحدّث ${halves.join(' و')}، وبعدها التطبيق بيفتح نفسه على النسخة الجديدة. مفيش حاجة تانية هتعملها.`);
        if (state && state.notes && updateModalNotes) {
            updateModalNotes.textContent = state.notes;
            updateModalNotes.classList.remove('hidden');
        }
        updateAction = 'full';
        if (updateActionBtn) {
            updateActionBtn.textContent = 'حدّث دلوقتي';
            updateActionBtn.classList.remove('hidden');
            updateActionBtn.disabled = false;
        }
        if (updateCloseBtn) updateCloseBtn.textContent = 'استنى';
        showProgressBar(false);
        return;
    }
    if (state && state.appBehind) {
        if (updateModalTitle) updateModalTitle.textContent = `فيه تحديث جديد v${state.latestVersion}`;
        if (latestApk && latestApk.kind === 'ota') {
            setUpdateStatus(`عندك v${APP_VERSION}، والجديد v${state.latestVersion}. التحديث ده بيتنزّل جوه التطبيق نفسه، مش محتاج تسطّب أي APK.`);
        } else {
            setUpdateStatus(state.source === 'github'
                ? `عندك v${APP_VERSION}، والجديد v${state.latestVersion} على جيتهاب.`
                : `عندك v${APP_VERSION}، والجديد v${state.latestVersion} على السيرفر.`);
        }
        if (state.notes && updateModalNotes) {
            updateModalNotes.textContent = state.notes;
            updateModalNotes.classList.remove('hidden');
        }
        updateAction = latestApk && latestApk.kind === 'desktop'
            ? 'desktop'
            : (latestApk && latestApk.kind === 'ota' ? 'ota' : 'install');
        if (updateAction === 'desktop' && updateActionBtn) {
            updateActionBtn.textContent = 'نزّل وحدّث';
        }
        if (updateAction === 'ota' && nativeMemoraInstall()) {
            hasBackgroundCheck().then((enabled) => {
                if (enabled || !updateModalNotes) return;
                const extra = 'التحديث ده بيجيب الكلام الجديد بس. الإشعار في الخلفية محتاج تسطيب الـ APK مرة واحدة.';
                updateModalNotes.textContent = (updateModalNotes.textContent ? updateModalNotes.textContent + ' ' : '') + extra;
                updateModalNotes.classList.remove('hidden');
            });
        }
        if (updateActionBtn) {
            updateActionBtn.textContent = updateAction === 'desktop'
                ? 'نزّل وحدّث'
                : (updateAction === 'ota' ? 'نزّل التحديث' : 'نزّل دلوقتي');
            updateActionBtn.classList.remove('hidden');
            updateActionBtn.disabled = false;
        }
        if (updateCloseBtn) updateCloseBtn.textContent = 'استنى';
        return;
    }
    if (state && state.serverBehind) {
        if (updateModalTitle) updateModalTitle.textContent = `تحديث السيرفر v${state.latestVersion}`;
        setUpdateStatus('ملفات السيرفر فيها إصدار أحدث من اللي شغال.');
        updateAction = 'server';
        if (updateActionBtn) {
            updateActionBtn.textContent = 'حدّث السيرفر';
            updateActionBtn.classList.remove('hidden');
            updateActionBtn.disabled = false;
        }
        if (updateCloseBtn) updateCloseBtn.textContent = 'استنى';
        return;
    }
    updateAction = 'none';
    if (updateModalTitle) updateModalTitle.textContent = 'إنت على آخر إصدار';
    const running = String((state && state.serverVersion) || '').trim();
    setUpdateStatus(`التطبيق v${APP_VERSION}${running ? ' والسيرفر v' + running : ''} — مفيش تحديث جديد دلوقتي.`);
    if (updateActionBtn) updateActionBtn.classList.add('hidden');
    if (updateCloseBtn) updateCloseBtn.textContent = 'إغلاق';
}

async function openUpdateDialog() {
    openUpdateModal();
    const state = await checkForUpdates({ force: true });
    renderUpdateDialog(state);
}

function wireInstallEvents() {
    if (installEventsWired) return;
    const installer = nativeInstaller();
    if (!installer || typeof installer.addListener !== 'function') return;
    installEventsWired = true;
    installer.addListener('installState', (data) => {
        const state = (data && data.state) || '';
        if (state === 'starting') {
            showProgressBar(true);
            setProgress(0);
            setUpdateStatus('بنجهز التنزيل…');
        } else if (state === 'downloading') {
            showProgressBar(true);
            const percent = Number(data && data.percent);
            if (Number.isFinite(percent)) {
                setProgress(percent);
            } else {
                const found = /(\d+)\s*%/.exec(String((data && data.message) || ''));
                if (found) setProgress(Number(found[1]));
            }
            setUpdateStatus('بينزّل التحديث…');
        } else if (state === 'downloaded') {
            setProgress(100);
            setUpdateStatus('خلص التنزيل، بفتح المثبّت…');
        } else if (state === 'opened') {
            setProgress(100);
            setUpdateStatus('أندرويد بيسألك تأكيد. دوس تثبيت، والتطبيق هيتقفل ويفتح على النسخة الجديدة.');
        } else if (state === 'needspermission') {
            setUpdateStatus('محتاج تسمح لميمورا إنها تثبّت التحديث، وبعدها ارجع واضغط تاني.');
            updateAction = 'permission';
            if (updateActionBtn) {
                updateActionBtn.textContent = 'افتح الإذن';
                updateActionBtn.classList.remove('hidden');
                updateActionBtn.disabled = false;
            }
        } else if (state === 'error') {
            setUpdateStatus(String((data && data.message) || 'حصلت مشكلة في التنزيل.'), true);
            showProgressBar(false);
            if (updateAction === 'ota') return;
            updateAction = 'install';
            if (updateActionBtn) {
                updateActionBtn.textContent = 'جرّب تاني';
                updateActionBtn.classList.remove('hidden');
                updateActionBtn.disabled = false;
            }
        }
    });
}

async function startAppInstall() {
    if (!latestApk) {
        setUpdateStatus('مفيش ملف تحديث على السيرفر لسه.', true);
        return;
    }
    const installer = nativeInstaller();
    if (!installer) {
        setUpdateStatus('التثبيت لازم يحصل من جوه تطبيق أندرويد، مش من المتصفح.', true);
        return;
    }
    const base = (typeof lastGoodBase !== 'undefined' && lastGoodBase) || API_BASE || window.location.origin;
    const url = /^https?:/i.test(latestApk.url)
        ? latestApk.url
        : `${String(base).replace(/\/+$/, '')}${latestApk.url}`;

    wireInstallEvents();
    showProgressBar(true);
    setProgress(0);
    setUpdateStatus(latestApk.source === 'github' ? 'بينزّل من جيتهاب…' : 'بيبدأ التنزيل من السيرفر…');
    if (updateActionBtn) {
        updateActionBtn.classList.add('hidden');
        updateActionBtn.disabled = true;
    }

    // The session token belongs to his server only; GitHub never sees it.
    const sendToken = latestApk.source === 'server';

    try {
        await installer.downloadAndInstall({
            url,
            fileName: latestApk.fileName,
            token: sendToken ? (authToken || '') : '',
            sha256: latestApk.sha256 || ''
        });
    } catch (err) {
        setUpdateStatus(`مش قادر أبدأ التنزيل: ${err.message || err}`, true);
        if (updateActionBtn) {
            updateActionBtn.textContent = 'جرّب تاني';
            updateActionBtn.classList.remove('hidden');
            updateActionBtn.disabled = false;
        }
    }
}

// The in-app update: index.html, app.js and index.css come down from the repo at the
// release's tag and replace the running interface. No Android installer is involved.
async function fetchTextSmart(url) {
    try {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res || !res.ok) throw new Error(`جيتهاب رد ${res ? res.status : 'بمشكلة'}`);
        return { text: await res.text(), total: Number(res.headers.get('content-length') || 0), res };
    } catch (err) {
        // A WebView that will not hand the page the file can still get it natively.
        const installer = nativeInstaller();
        if (!installer || typeof installer.fetchText !== 'function') throw err;
        wireInstallEvents();
        const answer = await installer.fetchText({ url });
        const text = String((answer && (answer.text || answer.data)) || '');
        if (!text) throw err;
        return { text, total: text.length, res: null };
    }
}

async function fetchBundleFiles(tag, version) {
    const base = `${RAW_BASE}/${tag}/`;
    const files = {};
    const html = await fetchTextSmart(base + 'index.html');
    if (!html.text || html.text.length < 200) throw new Error('ملفات التحديث مش موجودة على جيتهاب');
    // The tag must really carry this version, or we would be installing someone else's files.
    // version.json is bumped with every release and is the honest check. The stamp inside
    // index.html is not: a release that forgets to touch it made 2.6.17 impossible to install
    // on a 2.6.16 phone. So it is read when version.json cannot be, and otherwise corrected
    // here so the chip and the card cannot disagree after the reload.
    let tagVersion = '';
    try {
        const meta = await fetchTextSmart(base + 'version.json');
        tagVersion = normalizeVersion((JSON.parse(meta.text) || {}).version);
    } catch (err) {}
    const stamp = new RegExp(`MEMORA_APP_VERSION = "${version.replace(/\./g, '\\.')}"`);
    if (tagVersion) {
        if (tagVersion !== normalizeVersion(version)) throw new Error('نسخة الملفات مش مطابقة للتحديث');
    } else if (!stamp.test(html.text)) {
        throw new Error('نسخة الملفات مش مطابقة للتحديث');
    }
    files['index.html'] = html.text.replace(/window\.MEMORA_APP_VERSION = "[^"]*"/, `window.MEMORA_APP_VERSION = "${version}"`);

    const htmlSize = html.text.length;
    setProgress(10);
    const wanted = ['app.js', 'index.css'];
    const answers = await Promise.all(wanted.map((name) => fetchTextSmart(base + name)));
    let total = htmlSize;
    answers.forEach((a, i) => {
        if (!a.text || a.text.length < 50) throw new Error(`ملف ${wanted[i]} مش موجود في التحديث`);
        files[wanted[i]] = a.text;
        total += a.total || a.text.length;
    });
    setProgress(90);
    return files;
}

async function startDesktopUpdate() {
    if (!latestApk || latestApk.kind !== 'desktop' || !DESKTOP) return;
    if (updateActionBtn) {
        updateActionBtn.classList.add('hidden');
        updateActionBtn.disabled = true;
    }
    showProgressBar(true);
    setProgress(5);
    setUpdateStatus('بينزّل نسخة ويندوز الجديدة…');
    try {
        const result = await window.memoraDesktop.install(latestApk.version);
        if (!result || !result.ok) throw new Error((result && result.error) || 'مش قادر أنزّل التحديث');
        setProgress(100);
        setUpdateStatus('خلص. التطبيق هيقفل ويفتح على النسخة الجديدة.');
        updateAction = 'none';
    } catch (err) {
        setUpdateStatus(`مش قادر أنزّل التحديث: ${err.message || err}`, true);
        showProgressBar(false);
        updateAction = 'desktop';
        if (updateActionBtn) {
            updateActionBtn.textContent = 'جرّب تاني';
            updateActionBtn.classList.remove('hidden');
            updateActionBtn.disabled = false;
        }
    }
}

// Waits for the phone's server to answer again after it restarts, and for it to report the
// version we asked for. A server that never comes back is a failed half, not a silent one.
async function waitForServerVersion(target) {
    const started = Date.now();
    const deadline = started + 90000;
    while (Date.now() < deadline) {
        await updatePause(1500);
        const health = await fetchJson('/api/health', 5000).catch(() => null);
        const current = normalizeVersion(health && health.version);
        if (current && (!target || !versionIsNewer(target, current))) return true;
        setProgress(4 + Math.min(0.9, (Date.now() - started) / 90000) * 42);
    }
    return false;
}

// One tap, both halves, in an order that cannot leave him stuck. The server's files go
// first: if that half fails, the old interface is still talking to the old server, which is
// a working pair, and the card says which half failed. The interface bundle only goes in
// after the server is confirmed on the new version, because new files over an old server is
// the mix that breaks buttons.
async function startFullUpdate() {
    if (updateBusy) return;
    updateBusy = true;
    if (updateActionBtn) updateActionBtn.disabled = true;
    const state = lastUpdateState || {};
    const target = normalizeVersion(state.latestVersion) || normalizeVersion(APP_VERSION);
    let serverDone = !state.serverBehind;
    let bundleDone = !state.appBehind;
    let failure = '';

    showProgressBar(true);
    setProgress(3);

    if (!serverDone) {
        setUpdateStatus('١/٢ بحدّث ملفات السيرفر…');
        try {
            try {
                await api('/api/update/apply', { method: 'POST' });
            } catch (err) {
                // The server drops the line on purpose while it restarts.
            }
            setUpdateStatus('السيرفر بيرجع…');
            if (!(await waitForServerVersion(target))) failure = 'السيرفر مردّش على النسخة الجديدة بعد ما استنى دقيقة ونص';
        } catch (err) {
            failure = String((err && err.message) || 'مش عارف يحدّث السيرفر');
        }
        serverDone = !failure;
    }

    if (!serverDone) {
        showProgressBar(false);
        setUpdateStatus(`ملفات السيرفر ماحدثتش (${failure}). سيبت الواجهة زي ما هي عشان مفيش حاجة تتكسر. جرّب تاني.`, true);
        updateAction = 'full-recheck';
        if (updateActionBtn) {
            updateActionBtn.textContent = 'جرّب تاني';
            updateActionBtn.classList.remove('hidden');
            updateActionBtn.disabled = false;
        }
        updateBusy = false;
        return;
    }

    setProgress(50);
    if (!bundleDone) {
        setUpdateStatus('٢/٢ بنزّل الواجهة الجديدة…');
        try {
            const version = (latestApk && latestApk.version) || target;
            const files = await fetchBundleFiles((latestApk && latestApk.tag) || `v${version}`, version);
            setProgress(92);
            setUpdateStatus('بثبّت الواجهة…');
            if (!window.MemoraOta || typeof window.MemoraOta.install !== 'function') throw new Error('التحديث الجوّاني مش متاح في النسخة دي');
            if (!window.MemoraOta.install({ version, files, notes: (latestApk && latestApk.notes) || '' })) throw new Error('مش قادر يخزّن التحديث على الموبايل');
            bundleDone = true;
        } catch (err) {
            failure = String((err && err.message) || 'مش عارف ينزّل ملفات التحديث');
        }
    }

    if (!bundleDone) {
        showProgressBar(false);
        setUpdateStatus(`السيرفر اتحدّث خلاص، بس الواجهة الجديدة مانزلتش (${failure}). جرّب تاني عشان تكمّل الواجهة.`, true);
        updateAction = 'full-recheck';
        if (updateActionBtn) {
            updateActionBtn.textContent = 'جرّب تاني';
            updateActionBtn.classList.remove('hidden');
            updateActionBtn.disabled = false;
        }
        updateBusy = false;
        return;
    }

    setProgress(100);
    setUpdateStatus(`خلص. النسخة v${target} جاهزة — بفتحها دلوقتي.`);
    updateAction = 'full-restart';
    if (updateActionBtn) {
        updateActionBtn.textContent = 'افتح النسخة الجديدة';
        updateActionBtn.classList.remove('hidden');
        updateActionBtn.disabled = false;
    }
    updateBusy = false;
    setTimeout(() => {
        try { window.location.reload(); } catch (err) {}
    }, 1200);
}

async function startOtaUpdate() {
    if (!latestApk || latestApk.kind !== 'ota') return;
    if (!window.MemoraOta || typeof window.MemoraOta.install !== 'function') {
        setUpdateStatus('التحديث الجوّاني مش متاح في النسخة دي.', true);
        return;
    }
    if (updateActionBtn) {
        updateActionBtn.classList.add('hidden');
        updateActionBtn.disabled = true;
    }
    showProgressBar(true);
    setProgress(0);
    setUpdateStatus('بينزّل ملفات التحديث…');
    try {
        const version = latestApk.version;
        const files = await fetchBundleFiles(latestApk.tag || `v${version}`, version);
        setProgress(95);
        setUpdateStatus('بيركّب التحديث…');
        if (!window.MemoraOta.install({ version, files, notes: latestApk.notes })) {
            throw new Error('مش قادر يخزّن التحديث على الموبايل');
        }
        setProgress(100);
        setUpdateStatus(`خلص. النسخة v${version} جاهزة — بفتحها دلوقتي.`);
        updateAction = 'ota-restart';
        if (updateActionBtn) {
            updateActionBtn.textContent = 'افتح النسخة الجديدة';
            updateActionBtn.classList.remove('hidden');
            updateActionBtn.disabled = false;
        }
        // One tap is the whole update: the download already happened, so open it now
        // instead of asking for a second tap.
        setTimeout(() => {
            try { window.MemoraOta.restart(); } catch (err) {}
        }, 1200);
    } catch (err) {
        setUpdateStatus(`مش قادر أنزّل التحديث: ${err.message || err}`, true);
        showProgressBar(false);
        updateAction = 'ota';
        if (updateActionBtn) {
            updateActionBtn.textContent = 'جرّب تاني';
            updateActionBtn.classList.remove('hidden');
            updateActionBtn.disabled = false;
        }
    }
}

async function applyServerUpdate() {
    applyUpdateBtn.disabled = true;
    applyUpdateBtn.textContent = 'بيحدّث…';
    const target = normalizeVersion((lastUpdateState && lastUpdateState.latestVersion) || '');
    try {
        try {
            await api('/api/update/apply', { method: 'POST' });
        } catch (err) {
            // The server closes the line on purpose while it restarts.
        }
        updateNotes.textContent = 'السيرفر بيرجع على النسخة الجديدة…';
        if (await waitForServerVersion(target)) {
            updateNotes.textContent = `السيرفر بقى v${target || ''} خلاص. بعمل تحميل…`;
            setTimeout(() => window.location.reload(), 1500);
        } else {
            updateNotes.textContent = 'السيرفر مارجعش بعد التحديث. اتأكد إن ميمورا شغالة على الموبايل، وبعدها اعمل تحميل للصفحة.';
            applyUpdateBtn.disabled = false;
            applyUpdateBtn.textContent = 'جرّب تاني';
        }
    } catch (err) {
        applyUpdateBtn.disabled = false;
        applyUpdateBtn.textContent = 'حدّث دلوقتي';
        showBanner(err.message);
    }
}

if (updateBtn) {
    updateBtn.addEventListener('click', openUpdateDialog);
}

if (updateCloseBtn) {
    updateCloseBtn.addEventListener('click', () => {
        if (lastUpdateState.appBehind && lastUpdateState.latestVersion) {
            writeSnooze(lastUpdateState.latestVersion);
            setUpdatePill(false);
            setUpdateDot(false);
        }
        closeUpdateModal();
    });
}

if (updateModal) {
    updateModal.addEventListener('click', (event) => {
        if (event.target === updateModal) closeUpdateModal();
    });
}

if (updateActionBtn) {
    updateActionBtn.addEventListener('click', () => {
        if (updateAction === 'full') return startFullUpdate();
        if (updateAction === 'full-recheck') return openUpdateDialog();
        if (updateAction === 'full-restart') { window.location.reload(); return; }
        if (updateAction === 'install') return startAppInstall();
        if (updateAction === 'desktop') return startDesktopUpdate();
        if (updateAction === 'ota') return startOtaUpdate();
        if (updateAction === 'ota-restart') {
            if (window.MemoraOta) window.MemoraOta.restart();
            return;
        }
        if (updateAction === 'permission') {
            const installer = nativeInstaller();
            if (installer && typeof installer.openInstallSettings === 'function') {
                installer.openInstallSettings();
            }
            return;
        }
        if (updateAction === 'server') return applyServerUpdate();
    });
}

if (appUpdateBtn) {
    appUpdateBtn.addEventListener('click', openUpdateDialog);
}

applyUpdateBtn.addEventListener('click', () => openUpdateDialog());

async function loadUsbAccessLog() {
    if (!usbLogList || !usbLogSummary) return;
    usbLogList.textContent = '';
    try {
        const data = await api('/api/usb/access?limit=50');
        const stats = data.stats || {};
        const entries = Array.isArray(data.entries) ? data.entries : [];
        if (!entries.length) {
            usbLogSummary.textContent = 'مفيش محاولات دخول لسه.';
            const empty = document.createElement('p');
            empty.className = 'usb-log-empty';
            empty.textContent = 'كل مرة حد يفتح الفلاشة، الطلب بيوصل هنا: مين طلبه، إمتى، وإنت وافقت ولا لأ.';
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
            who.textContent = `${entry.device || 'جهاز مش معروف'} · ${entry.user || 'مستخدم مش معروف'}`;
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
                    f.textContent = 'جهاز جديد';
                    flags.append(f);
                }
                if (entry.night) {
                    const f = document.createElement('span');
                    f.className = 'usb-flag';
                    f.textContent = 'بالليل متأخر';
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
        usbLogSummary.textContent = 'مش قادر أجيب سجل الفلاشة.';
        const p = document.createElement('p');
        p.className = 'usb-log-empty';
        p.textContent = err.message;
        usbLogList.append(p);
    }
}

const USB_DECISION_LABEL = {
    approved: 'موافق',
    denied: 'مرفوض',
    timeout: 'انتهى الوقت',
    pending: 'مستني',
    error: 'خطأ',
    'no-setup': 'مفيش موافقة',
    'auto-lock': 'اتقفل لوحده',
    unknown: 'مش معروف'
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

// A block is a real control, so a mistap must not do it: the first tap asks, the second does.
function twoStepButton(label, confirmLabel, action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-secondary';
    btn.textContent = label;
    let armed = false;
    let timer = null;
    const disarm = () => {
        armed = false;
        btn.textContent = label;
        btn.classList.remove('danger');
    };
    btn.addEventListener('click', async () => {
        if (!armed) {
            armed = true;
            btn.textContent = confirmLabel;
            btn.classList.add('danger');
            timer = setTimeout(disarm, 4000);
            return;
        }
        clearTimeout(timer);
        btn.disabled = true;
        try {
            await action();
        } catch (err) {
            showBanner(err.message);
        } finally {
            btn.disabled = false;
            disarm();
        }
    });
    return btn;
}

async function loadAdminOverview() {
    loadBlockedDevices();
    loadPendingDevices();
    try {
        const data = await api('/api/admin/overview');
        if (!data || !data.version || !Array.isArray(data.users)) {
            // An older server can answer without the admin details this panel expects.
            systemVersionBadge.textContent = 'v?';
            adminStats.textContent = 'السيرفر رد بس مبعتش تفاصيل الأدمن. غالباً نسخة قديمة؛ شوف فحص السيرفر تحت.';
            return;
        }
        systemVersionBadge.textContent = `v${data.version.version}`;
        adminStats.textContent = `Users: ${data.users.length} | Tasks: ${data.tasks.length} | Telegram: ${data.telegramEnabled ? 'active' : 'off'}`;
        G(`at-count`).textContent = `Goes to ` + data.users.length + ` account(s): ` + data.users.map((u) => u.username || u.email).join(`, `);
        G(`at-res`).dataset.n = String(data.users.length);

        document.getElementById('tool-primary-url').value = localStorage.getItem(API_URL_KEY) || '';
        document.getElementById('tool-backup-url').value = data.settings.BACKUP_URL || '';
        document.getElementById('tool-port').value = data.settings.PORT || 3000;
        document.getElementById('tool-allow-signup').checked = Boolean(data.settings.ALLOW_SIGNUP);
        document.getElementById('tool-require-otp').checked = Boolean(data.settings.REQUIRE_OTP);

        adminUsers.innerHTML = '';

        data.users.forEach((u) => {
            const row = document.createElement('div');
            row.className = 'admin-user-row';

            const info = document.createElement('span');
            info.textContent = `${u.username} (${u.email})`;
            if (u.role === 'admin') {
                const roleBadge = document.createElement('span');
                roleBadge.className = 'admin-badge';
                roleBadge.textContent = 'أدمن';
                info.append(' ', roleBadge);
            } else {
                info.append(' [مستخدم]');
            }
            if (u.banned || u.blocked) {
                const chip = document.createElement('span');
                chip.className = 'account-state ' + (u.banned ? 'banned' : 'blocked');
                chip.textContent = u.banned ? 'مبند' : 'محظور';
                info.append(' ', chip);
            }
            row.append(info);

            if (u.blocked && u.blockedBy) {
                const meta = document.createElement('span');
                meta.className = 'account-meta';
                const when = u.blockedAt ? new Date(u.blockedAt).toLocaleString('ar-EG') : '';
                meta.textContent = `اتحظر بواسطة ${u.blockedBy}${when ? ' · ' + when : ''}`;
                row.append(meta);
            }

            const btns = document.createElement('div');
            btns.className = 'tool-actions';

            if (u.id !== currentUser.id && !u.isOwner) {
                if (!u.blocked) {
                    btns.append(
                        twoStepButton('حظر', 'متأكد؟ حظر', async () => {
                            await api('/api/admin/accounts/block', {
                                method: 'POST',
                                body: JSON.stringify({ userId: u.id, mode: 'block' })
                            });
                            showBanner(`اتحظر ${u.username} ومش هيعرف يدخل.`);
                            loadAdminOverview();
                        }),
                        twoStepButton('باند', 'متأكد؟ باند', async () => {
                            await api('/api/admin/accounts/block', {
                                method: 'POST',
                                body: JSON.stringify({ userId: u.id, mode: 'ban' })
                            });
                            showBanner(`اتبند ${u.username}، والإيميل بتاعه مش هيعمل حساب تاني.`);
                            loadAdminOverview();
                        })
                    );
                } else {
                    const back = document.createElement('button');
                    back.type = 'button';
                    back.className = 'btn-secondary';
                    back.textContent = 'فك الحظر';
                    back.addEventListener('click', async () => {
                        back.disabled = true;
                        try {
                            await api('/api/admin/accounts/unblock', {
                                method: 'POST',
                                body: JSON.stringify({ userId: u.id })
                            });
                            showBanner(`اتفك الحظر عن ${u.username}. يقدر يدخل تاني.`);
                            loadAdminOverview();
                        } catch (err) {
                            showBanner(err.message);
                        } finally {
                            back.disabled = false;
                        }
                    });
                    btns.append(back);
                }
            }

            if (u.id !== currentUser.id && !u.isOwner) {
                const roleBtn = document.createElement('button');
                roleBtn.type = 'button';
                roleBtn.className = 'btn-secondary';
                roleBtn.textContent = u.role === 'admin' ? 'خليه مستخدم' : 'خليه أدمن';
                roleBtn.addEventListener('click', async () => {
                    try {
                        await api(`/api/admin/users/${u.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ role: u.role === 'admin' ? 'user' : 'admin' })
                        });
                        loadAdminOverview();
                    } catch (err) {
                        // A rejected role change used to look like nothing happened at all.
                        showBanner(err.message);
                    }
                });

                const del = document.createElement('button');
                del.type = 'button';
                del.className = 'btn-secondary';
                del.textContent = 'شيل';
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

const accountsRefreshBtn = document.getElementById('accounts-refresh');
if (accountsRefreshBtn) accountsRefreshBtn.addEventListener('click', () => loadAdminOverview());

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
    showBanner('روابط السيرفر والبورت اتحدّثوا!');
    setTimeout(() => window.location.reload(), 800);
});

document.getElementById('tool-save-toggles').addEventListener('click', async () => {
    await api('/api/admin/settings', {
        method: 'POST',
        body: JSON.stringify({
            ALLOW_SIGNUP: document.getElementById('tool-allow-signup').checked,
            REQUIRE_OTP: document.getElementById('tool-require-otp').checked,
        })
    });
    showBanner('إعدادات الدخول وواتساب اتحفظت!');
});

document.getElementById('tool-save-tg').addEventListener('click', async () => {
    const token = document.getElementById('tool-tg-token').value.trim();
    if (!token) return showBanner('اكتب توكن بوت تليجرام الأول');
    await api('/api/admin/settings', { method: 'POST', body: JSON.stringify({ TELEGRAM_BOT_TOKEN: token }) });
    document.getElementById('tool-tg-token').value = '';
    showBanner('توكن تليجرام اتحدّث!');
    loadAdminOverview();
});

document.getElementById('tool-send-tg').addEventListener('click', async () => {
    const msg = document.getElementById('tool-tg-msg').value.trim() || 'تجربة من لوحة تحكم ميمورا';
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
        showBanner('الحساب اتعمل!');
        loadAdminOverview();
    } catch (err) {
        showBanner(err.message);
    }
});

const B = document.createElement(`div`);
B.className = `tool-box`;
B.innerHTML = `<h3>٥. مهمة لكل الحسابات</h3><label>اسم المهمة</label><input id=at-title><label>تفاصيل (اختياري)</label><input id=at-note><label>ميعاد (اختياري)</label><input id=at-due type=datetime-local><p id=at-count></p><button type=button id=at-go class=btn-primary>ضيف المهمة لكل الحسابات</button><p id=at-res></p>`;
document.querySelector(`.tools-grid`).append(B);
const G = (i) => document.getElementById(i);
G(`at-go`).addEventListener(`click`, async () => {
    const b = G(`at-go`), o = G(`at-res`), t = G(`at-title`).value.trim();
    if (!t) { o.textContent = `اكتب اسم المهمة الأول.`; return; }
    const n = Number(o.dataset.n || 0);
    if (!n || !confirm(`أضيف المهمة دي لـ ` + n + ` حساب؟`)) return;
    b.disabled = true; b.textContent = `بيبعت…`; o.textContent = ``;
    try {
        const r = await api(`/api/admin/tasks/broadcast`, { method: `POST`, body: JSON.stringify({ title: t, note: G(`at-note`).value.trim(), dueAt: G(`at-due`).value }) });
        o.textContent = `اتضافت في ` + r.created + ` من ` + r.accounts + ` حساب.` + (r.skipped ? ` اتخطّى ` + r.skipped + `.` : ``);
        G(`at-title`).value = ``; G(`at-note`).value = ``; G(`at-due`).value = ``;
        loadAdminOverview();
    } catch (e) { o.textContent = e.message; }
    b.disabled = false; b.textContent = `ضيف المهمة لكل الحسابات`;
});

const N = document.createElement('div');
N.className = 'tool-box';
N.innerHTML = '<h3 dir="auto">٦. الإشعارات</h3><p id="nt-state" dir="auto"></p><button type="button" id="nt-test" class="btn-primary">ابعت إشعار تجربة</button><p id="nt-res" dir="auto"></p>';
document.querySelector('.tools-grid').append(N);
(function () {
    const ntState = document.getElementById('nt-state');
    const ntRes = document.getElementById('nt-res');
    const ntBtn = document.getElementById('nt-test');

    function paintNotifState() {
        if (!('Notification' in window)) {
            ntState.textContent = 'الجهاز ده مش بيدعم الإشعارات.';
            return;
        }
        ntState.textContent = 'الإذن: ' + permissionInArabic(Notification.permission);
    }

    paintNotifState();

    ntBtn.addEventListener('click', async () => {
        ntRes.textContent = '';
        try {
            if (!('Notification' in window)) throw new Error('الإشعارات مش متاحة على الجهاز ده');
            if (Notification.permission !== 'granted') {
                const answer = await Notification.requestPermission();
                paintNotifState();
                if (answer !== 'granted') throw new Error('الإذن ' + permissionInArabic(answer) + '. اسمح بالإشعارات لميمورا من إعدادات أندرويد.');
            }
            new Notification('ميمورا - إشعار تجربة', {
                body: 'لو قريت ده في شريط الإشعارات، يبقى تنبيهات المكان هتوصل بنفس الطريقة.'
            });
            ntRes.textContent = 'اتبعت. بص على شريط الإشعارات.';
        } catch (err) {
            ntRes.textContent = err.message;
        }
    });
})();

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
    showBanner('بعدّ إعادة تشغيل السيرفر…');
    setTimeout(() => window.location.reload(), 2000);
});

if (adminToggleBtn) adminToggleBtn.addEventListener('click', () => {
    const willOpen = adminPanel.classList.contains('hidden');
    adminPanel.classList.toggle('hidden');
    if (willOpen) {
        loadAdminOverview();
        runServerCheck();
    }
});

const serverCheckBtn = document.getElementById('server-check-btn');
if (serverCheckBtn) serverCheckBtn.addEventListener('click', runServerCheck);

// "عندي إنفيت": one field and nothing else. The account is already on the server, so the
// code is the whole credential: no name, no password, and no account gets made here.
function showInviteForm(open) {
    if (!inviteForm) return;
    inviteForm.classList.toggle('hidden', !open);
    authForm.classList.toggle('hidden', open);
    authTabsContainer.classList.toggle('hidden', open);
    const guestBlock = document.querySelector('.auth-guest');
    if (guestBlock) guestBlock.classList.toggle('hidden', open);
    authInviteBtn.classList.toggle('hidden', open);
    if (open) {
        if (inviteError) inviteError.classList.add('hidden');
        setTimeout(() => { if (inviteCode) inviteCode.focus(); }, 60);
    }
}

if (authInviteBtn) {
    authInviteBtn.addEventListener('click', () => showInviteForm(true));
}

if (inviteBackBtn) {
    inviteBackBtn.addEventListener('click', () => {
        showInviteForm(false);
        if (inviteForm) inviteForm.reset();
    });
}

if (inviteForm) {
    inviteForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (inviteError) inviteError.classList.add('hidden');
        const code = inviteCode ? inviteCode.value.trim().toUpperCase() : '';
        if (!code) {
            if (inviteError) {
                inviteError.textContent = 'الصق الكود الأول.';
                inviteError.classList.remove('hidden');
            }
            return;
        }
        if (inviteSubmitBtn) inviteSubmitBtn.disabled = true;
        if (inviteSpinner) inviteSpinner.classList.remove('hidden');
        if (inviteBtnLabel) inviteBtnLabel.textContent = 'بندخّلك…';
        try {
            const data = await api('/api/auth/invite', {
                method: 'POST',
                body: JSON.stringify({ code })
            });
            authToken = data.token;
            localStorage.setItem(TOKEN_KEY, authToken);
            rememberDeviceToken(data);
            markSignedIn();
            if (inviteForm) inviteForm.reset();
            showInviteForm(false);
            showLoadingView();
            await Promise.all([
                loadTasks(),
                new Promise((resolve) => setTimeout(resolve, 900))
            ]);
            showAppView(data.user);
            updateNotificationUI();
            requestPermissions();
        } catch (err) {
            showAuthView();
            showInviteForm(true);
            if (inviteError) {
                inviteError.textContent = inArabic(err.message);
                inviteError.classList.remove('hidden');
            }
        } finally {
            if (inviteSubmitBtn) inviteSubmitBtn.disabled = false;
            if (inviteSpinner) inviteSpinner.classList.add('hidden');
            if (inviteBtnLabel) inviteBtnLabel.textContent = 'دخول بالكود';
        }
    });
}

authForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    authError.classList.add('hidden');
    authRetryRow.classList.add('hidden');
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
            otpInfo.textContent = 'بعتنالك كود تحقق على تيليجرام. اكتبه تحت:';
            authForm.classList.add('hidden');
            otpForm.classList.remove('hidden');
            otpError.classList.add('hidden');
            authOtp.focus();
            return;
        }

        authToken = data.token;
        localStorage.setItem(TOKEN_KEY, authToken);
        rememberDeviceToken(data);
        markSignedIn();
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
        showAuthView();
        authError.textContent = inArabic(err.message);
        authError.classList.remove('hidden');
        authRetryRow.classList.remove('hidden');
    } finally {
        setAuthLoading(false);
    }
});

otpForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    otpError.classList.add('hidden');
    otpRetryRow.classList.add('hidden');

    const code = authOtp.value.trim();
    if (!code) return;

    try {
        const data = await api('/api/auth/verify-otp', {
            method: 'POST',
            body: JSON.stringify({ phone: pendingOtpPhone, code })
        });

        authToken = data.token;
        localStorage.setItem(TOKEN_KEY, authToken);
        rememberDeviceToken(data);
        markSignedIn();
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
        showAuthView();
        otpForm.classList.remove('hidden');
        authForm.classList.add('hidden');
        otpError.textContent = inArabic(err.message);
        otpError.classList.remove('hidden');
        otpRetryRow.classList.remove('hidden');
    }
});

// One tap to try the same request again after a timeout or an unreachable server.
authRetryBtn.addEventListener('click', () => {
    authRetryRow.classList.add('hidden');
    authForm.requestSubmit();
});

otpRetryBtn.addEventListener('click', () => {
    otpRetryRow.classList.add('hidden');
    otpForm.requestSubmit();
});

backAuthBtn.addEventListener('click', () => {
    otpForm.classList.add('hidden');
    authForm.classList.remove('hidden');
    otpError.classList.add('hidden');
});

signoutBtn.addEventListener('click', async () => {
    if (guestMode) {
        guestMode = false;
        tasks = [];
        renderTasks();
        if (signoutBtn) signoutBtn.textContent = 'خروج';
        showAuthView();
        return;
    }

    try {
        await api('/api/auth/signout', { method: 'POST' });
    } catch {
        // Ignore network errors during signout
    }
    // Signing out on purpose: do not walk straight back in through the address binding.
    localStorage.setItem(SIGNED_OUT_KEY, '1');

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

// Anything the browser says in English reaches the screen as Arabic.
// granted / denied / default are the browser's own words.
function permissionInArabic(value) {
    const v = String(value || '').toLowerCase();
    if (v === 'granted') return 'مسموح';
    if (v === 'denied') return 'مرفوض';
    if (v === 'default') return 'لسه ما اتحددش';
    return v;
}

function inArabic(text) {
    const raw = String(text == null ? '' : text).trim();
    if (!raw) return raw;
    const map = {
        'Failed to fetch': 'مش قادر أوصل بالسيرفر',
        'NetworkError when attempting to fetch resource.': 'مش قادر أوصل بالسيرفر',
        'The operation was aborted.': 'الطلب خد وقت طويل',
        'Load failed': 'مش قادر أوصل بالسيرفر'
    };
    if (map[raw]) return map[raw];
    if (/^Failed to fetch/i.test(raw)) return 'مش قادر أوصل بالسيرفر';
    if (/network/i.test(raw) && !/[\u0600-\u06FF]/.test(raw)) return 'مش قادر أوصل بالسيرفر';
    return raw;
}

function showBanner(text, onRetry, isError) {
    alertBox.innerHTML = '';
    alertBox.classList.toggle('alert-error', !!isError);
    const msg = document.createElement('span');
    msg.className = 'alert-text';
    // One line per sentence, each with its own direction, so Arabic and Latin text do not mix.
    String(text).split('\n').forEach((line) => {
        const part = document.createElement('span');
        part.className = 'alert-text-line';
        part.dir = 'auto';
        part.textContent = inArabic(line);
        msg.append(part);
    });
    alertBox.append(msg);
    if (typeof onRetry === 'function') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-secondary alert-retry';
        btn.textContent = 'جرّب تاني';
        btn.addEventListener('click', () => {
            alertBox.classList.add('hidden');
            onRetry();
        });
        alertBox.append(btn);
    }
    alertBox.classList.remove('hidden');
}

// Shown whenever a server call could not be reached at all. Retry re-syncs the queue and
// reloads the task list, so the app recovers the moment the server is back.
function showServerDownBanner() {
    showBanner(serverUnreachableMessage(), () => {
        flushQueue()
            .then(() => loadTasks())
            .catch((err) => showBanner(err.message, null, true));
    }, true);
}

function sendReminder(task, distance) {
    const placeLabel = task.placeName ? ` (${task.placeName})` : '';
    const message = `You are near your task location${placeLabel}: ${task.title} (${distance}m away)`;

    showBanner(message);

    if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('ميمورا - تنبيه مكان', {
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
        notifStatus.textContent = 'الإشعارات: مش مدعومة';
        return;
    }

    if (Notification.permission === 'granted') {
        notifDot.className = 'dot ok';
        notifStatus.textContent = 'الإشعارات: مفعّلة';
    } else if (Notification.permission === 'denied') {
        notifDot.className = 'dot err';
        notifStatus.textContent = 'الإشعارات: مقفولة من المتصفح';
    } else {
        notifDot.className = 'dot';
        notifStatus.textContent = 'الإشعارات: مستنية الإذن';
    }
}

function startLocationWatch() {
    if (!('geolocation' in navigator)) {
        locDot.className = 'dot err';
        locStatus.textContent = 'الموقع: مش مدعوم';
        return;
    }

    if (watchId !== null) return;

    locStatus.textContent = 'الموقع: بيدوّر…';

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
                ? 'الموقع: الإذن مرفوض'
                : 'الموقع: مش متاح';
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
    try {
        const data = await api('/api/tasks');
        tasks = Array.isArray(data.tasks) ? data.tasks : [];
        renderTasks();
        if (data && data.__offline) showServerDownBanner();
        return tasks;
    } catch (err) {
        if (err && err.offline) {
            showServerDownBanner();
            return tasks;
        }
        throw err;
    }
}

function updateStats() {
    const total = tasks.length;
    const done = tasks.filter((t) => t.done).length;
    const now = Date.now();
    const overdue = tasks.filter((t) => !t.done && t.dueAt && Date.parse(t.dueAt) < now).length;
    const percent = total ? Math.round((done / total) * 100) : 0;
    activeCount.textContent = total - done;
    overdueCount.textContent = overdue;
    percentCount.textContent = total ? `${percent}%` : '0%';
    if (statsProgressFill) statsProgressFill.style.width = `${percent}%`;
}

// "بعد ساعتين" / "متأخر 3 ساعات" reads better on a card than a raw date.
function relativeDue(dueMs) {
    const diff = dueMs - Date.now();
    const mins = Math.max(1, Math.round(Math.abs(diff) / 60000));
    const hours = Math.round(mins / 60);
    const days = Math.round(hours / 24);
    const amount = mins < 60 ? `${mins} دقيقة` : (hours < 24 ? `${hours} ساعة` : `${days} يوم`);
    return diff >= 0 ? `بعد ${amount}` : `متأخر ${amount}`;
}

let justAddedTaskId = null;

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

        const icon = document.createElement('div');
        icon.className = 'empty-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s7-6.3 7-11a7 7 0 1 0-14 0c0 4.7 7 11 7 11z"/><circle cx="12" cy="10" r="2.6"/></svg>';

        const heading = document.createElement('h3');
        heading.dir = 'auto';
        heading.textContent = 'مفيش مهام لسه';

        const line = document.createElement('p');
        line.dir = 'auto';
        line.textContent = 'ضيف مهمة، وحدد مكانها من الخريطة، وهنفكرك لما تقرب منه.';

        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'btn-primary';
        addBtn.dir = 'auto';
        addBtn.textContent = '+ إضافة مهمة';
        addBtn.addEventListener('click', () => {
            const form = document.getElementById('task-form');
            if (form) form.scrollIntoView({ behavior: 'smooth', block: 'center' });
            titleInput.focus();
        });

        empty.append(icon, heading, line, addBtn);
        taskList.append(empty);
    } else {
        filtered.forEach((task) => {
            const card = document.createElement('article');
            card.className = 'card';
            if (task.done) card.classList.add('completed');
            if (justAddedTaskId !== null && String(task.id) === String(justAddedTaskId)) {
                card.classList.add('just-added');
                justAddedTaskId = null;
            }

            let distanceText = '';
            let isNear = false;
            const limit = task.radius || 200;

            if (task.lat !== null && task.lng !== null) {
                if (userCoords) {
                    const dist = getDistance(
                        userCoords.latitude,
                        userCoords.longitude,
                        task.lat,
                        task.lng
                    );
                    isNear = dist <= limit && !task.done;
                    distanceText = isNear
                        ? `إنت قريب من المكان (${dist} متر) · هنفكرك في حدود ${limit} متر`
                        : `هنفكرك لما تقرب من المكان في حدود ${limit} متر · إنت على ${dist} متر`;
                } else {
                    distanceText = `هنفكرك لما تقرب من المكان في حدود ${limit} متر`;
                }
            }

            if (isNear) card.classList.add('nearby');

            const top = document.createElement('div');
            top.className = 'card-top';

            const tag = document.createElement('span');
            tag.className = 'tag';
            if (task.placeName) {
                tag.innerHTML = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s7-6.3 7-11a7 7 0 1 0-14 0c0 4.7 7 11 7 11z"/><circle cx="12" cy="10" r="2.4"/></svg>';
                const placeLabel = document.createElement('span');
                placeLabel.textContent = task.placeName;
                tag.append(placeLabel);
            } else {
                tag.textContent = 'مهمة';
            }

            const actions = document.createElement('div');
            actions.className = 'card-actions';

            const toggleBtn = document.createElement('button');
            toggleBtn.type = 'button';
            toggleBtn.className = 'icon-btn toggle-btn';
            toggleBtn.textContent = '✓';
            toggleBtn.title = 'خلّصها';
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
            deleteBtn.title = 'امسح المهمة';
            deleteBtn.addEventListener('click', async () => {
                await api(`/api/tasks/${task.id}`, { method: 'DELETE' });
                tasks = tasks.filter((t) => t.id !== task.id);
                renderTasks();
                updateGuestLimitHint();
            });

            actions.append(toggleBtn, deleteBtn);
            top.append(tag, actions);
            if (task.fromAdmin) {
                const src = document.createElement("span");
                src.className = "tag";
                src.style.marginLeft = "6px";
                src.style.background = "rgba(124,92,255,.18)";
                src.style.color = "#c7b8ff";
                src.textContent = "من ميمورا";
                top.insertBefore(src, actions);
            }

            const title = document.createElement('h2');
            title.textContent = task.title;

            const note = document.createElement('p');
            note.textContent = task.note || '';
            if (!task.note) note.classList.add('hidden');
            if (task.fromAdmin && task.note) {
                const ns = document.createElement("span");
                ns.style.color = "#c7b8ff";
                ns.style.fontSize = "11px";
                ns.style.marginRight = "6px";
                ns.textContent = "من ميمورا";
                note.prepend(ns);
            }

            card.append(top, title, note);

            if (task.dueAt) {
                const dueMs = Date.parse(task.dueAt);
                if (Number.isFinite(dueMs)) {
                    const due = document.createElement('div');
                    due.className = 'due-meta';
                    due.dir = 'auto';
                    if (!task.done && dueMs < Date.now()) due.classList.add('overdue');

                    const chip = document.createElement('span');
                    chip.className = 'due-chip';
                    chip.textContent = task.done ? 'خلصت' : relativeDue(dueMs);

                    const when = document.createElement('span');
                    when.className = 'due-when';
                    when.textContent = new Date(dueMs).toLocaleString(undefined, {
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit'
                    });

                    due.append(chip, when);
                    card.append(due);
                }
            }

            if (task.lat !== null && task.lng !== null) {
                const meta = document.createElement('div');
                meta.className = 'location-meta';
                const bell = document.createElement('span');
                bell.className = 'remind-bell';
                bell.setAttribute('aria-hidden', 'true');
                bell.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>';
                const line = document.createElement('span');
                line.dir = 'auto';
                line.textContent = distanceText;
                meta.append(bell, line);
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
        justAddedTaskId = data.task && data.task.id;
        taskForm.reset();
        radiusInput.value = 200;
        updateRadiusHint();
        titleInput.focus();

        if (data && data.__offline) showServerDownBanner();

        checkNearbyTasks();
        renderTasks();
        updateGuestLimitHint();
    } catch (err) {
        if (err && err.offline) {
            showServerDownBanner();
            return;
        }
        showBanner(err.message);
    }
});

if (moreOptionsBtn && moreOptions) {
    moreOptionsBtn.addEventListener('click', () => {
        const open = !moreOptions.classList.toggle('hidden');
        moreOptionsBtn.classList.toggle('open', open);
        moreOptionsBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        const label = moreOptionsBtn.querySelector('span');
        if (label) label.textContent = open ? 'خيارات أقل' : 'خيارات أكتر';
    });
}

useMyLocBtn.addEventListener('click', () => {
    if (!('geolocation' in navigator)) {
        showBanner('المتصفح ده مش بيدعم تحديد الموقع');
        return;
    }

    useMyLocBtn.textContent = 'بجيب مكانك…';

    navigator.geolocation.getCurrentPosition(
        (pos) => {
            latInput.value = pos.coords.latitude.toFixed(6);
            lngInput.value = pos.coords.longitude.toFixed(6);
            userCoords = pos.coords;
            useMyLocBtn.textContent = 'مكاني الحالي';
            startLocationWatch();
        },
        () => {
            useMyLocBtn.textContent = 'مكاني الحالي';
            showBanner('اسمح بإذن الموقع عشان أملّي الإحداثيات');
        },
        { enableHighAccuracy: true }
    );
});

// ---------------------------------------------------------------------------
// Map picker: OpenStreetMap tiles drawn by Leaflet, both bundled inside the app.
// No API key, no Google account, nothing to configure.
// ---------------------------------------------------------------------------
// The reminder idea in one plain sentence, kept in step with the radius field.
const radiusHint = document.getElementById('radius-hint');

function updateRadiusHint() {
    if (!radiusHint) return;
    const meters = parseInt(radiusInput.value, 10);
    const shown = Number.isFinite(meters) && meters > 0 ? meters : 200;
    radiusHint.innerHTML = 'هنفكرك لما تقرب من المكان في حدود <b>' + shown + '</b> متر';
}

if (radiusInput) {
    radiusInput.addEventListener('input', updateRadiusHint);
    updateRadiusHint();
}

const mapModal = document.getElementById('map-modal');
const mapCanvas = document.getElementById('map-canvas');
const mapStatus = document.getElementById('map-status');
const mapConfirmBtn = document.getElementById('map-confirm');
const mapCancelBtn = document.getElementById('map-cancel');
const pickOnMapBtn = document.getElementById('pick-on-map-btn');
const mapLocateBtn = document.getElementById('map-locate');

let pickMap = null;
let pickMarker = null;
let posMarker = null;
let posCircle = null;
let posWatchId = null;
let followMe = false;   // the map keeps him centred until he pans, zooms or drops a pin
let programmaticUntil = 0;   // ignore the map events our own recentre causes

function pickerStart() {
    const lat = Number(latInput.value);
    const lng = Number(lngInput.value);
    if (latInput.value.trim() && lngInput.value.trim() && Number.isFinite(lat) && Number.isFinite(lng)) return [lat, lng];
    if (userCoords) return [userCoords.latitude, userCoords.longitude];
    return [30.0444, 31.2357];
}

// His own position, drawn Google-Maps style: a blue dot with a translucent accuracy circle.
// It keeps moving while the sheet is open and is never the pin that gets confirmed.
function updatePositionLayer(pos) {
    if (!pickMap) return;
    const lat = pos.coords.latitude;
    const lng = pos.coords.longitude;
    const accuracy = Math.max(5, Number(pos.coords.accuracy) || 25);

    if (!posMarker) {
        posCircle = L.circle([lat, lng], {
            radius: accuracy,
            color: '#1a73e8',
            weight: 1,
            opacity: 0.4,
            fillColor: '#1a73e8',
            fillOpacity: 0.15,
            interactive: false
        }).addTo(pickMap);

        posMarker = L.circleMarker([lat, lng], {
            radius: 7,
            color: '#ffffff',
            weight: 3,
            opacity: 1,
            fillColor: '#1a73e8',
            fillOpacity: 1,
            interactive: false
        }).addTo(pickMap);
    } else {
        posMarker.setLatLng([lat, lng]);
        posCircle.setLatLng([lat, lng]).setRadius(accuracy);
    }

    // Like Google Maps: while he has not moved the map himself, it follows him.
    if (followMe) {
        programmaticUntil = Date.now() + 900;
        pickMap.panTo([lat, lng], { animate: true, duration: 0.25 });
    }
}

function startPositionWatch() {
    if (!('geolocation' in navigator) || posWatchId !== null) return;
    posWatchId = navigator.geolocation.watchPosition(
        (pos) => {
            userCoords = pos.coords;
            updatePositionLayer(pos);
        },
        () => {},
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
    );
}

function stopPositionWatch() {
    if (posWatchId !== null) {
        navigator.geolocation.clearWatch(posWatchId);
        posWatchId = null;
    }
}

function placePick(lat, lng) {
    if (!pickMap) return;
    if (!pickMarker) {
        pickMarker = L.marker([lat, lng], { draggable: true }).addTo(pickMap);
        pickMarker.on('dragend', () => {
            const p = pickMarker.getLatLng();
            mapStatus.textContent = 'الدبوس عند ' + p.lat.toFixed(5) + ', ' + p.lng.toFixed(5);
        });
    } else {
        pickMarker.setLatLng([lat, lng]);
    }
    mapStatus.textContent = 'الدبوس عند ' + lat.toFixed(5) + ', ' + lng.toFixed(5);
}

// True while the place name came from the picker itself, so it can be refreshed when the
// pin moves. Typing in the field takes it over and the app stops rewriting it.
let placeNameAuto = false;
placeInput.addEventListener('input', () => {
    placeNameAuto = false;
});

function getCurrentPositionOnce(timeoutMs) {
    return new Promise((resolve, reject) => {
        if (!('geolocation' in navigator)) {
            reject(new Error('تحديد الموقع مش مدعوم'));
            return;
        }
        navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            timeout: timeoutMs || 8000,
            maximumAge: 30000
        });
    });
}

function openMapPicker() {
    if (!window.L) {
        showBanner('الخريطة مش قادرة تفتح في النسخة دي');
        return;
    }

    const hasTypedCoords = latInput.value.trim() !== '' && lngInput.value.trim() !== '';
    const start = pickerStart();
    mapModal.classList.remove('hidden');

    if (!pickMap) {
        pickMap = L.map(mapCanvas).setView(start, hasTypedCoords ? 14 : 16);
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; OpenStreetMap contributors'
        }).addTo(pickMap);
        pickMap.on('click', (e) => {
            followMe = false;
            placePick(e.latlng.lat, e.latlng.lng);
        });
        // Panning or zooming by hand stops the follow; our own recentre does not.
        const handsOff = () => { if (Date.now() > programmaticUntil) followMe = false; };
        pickMap.on('dragstart', handsOff);
        pickMap.on('zoomstart', handsOff);
    } else {
        pickMap.setView(start, hasTypedCoords ? 14 : 16);
    }

    if (hasTypedCoords) {
        followMe = false;
        placePick(Number(latInput.value), Number(lngInput.value));
    } else {
        if (pickMarker) {
            pickMarker.remove();
            pickMarker = null;
        }
        followMe = true;
        mapStatus.textContent = 'بجيب مكانك...';
        centerOnCurrentPosition();
    }

    startPositionWatch();

    // Leaflet measures its container, so it needs one resize after the modal becomes visible.
    setTimeout(() => pickMap.invalidateSize(), 80);
}

// Opens on the phone's own position with the pin already on it. When the fix is not
// available the map simply stays where it was and says so, with no error dialog.
async function centerOnCurrentPosition() {
    try {
        const pos = await getCurrentPositionOnce(8000);
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        userCoords = pos.coords;
        if (!pickMap || mapModal.classList.contains('hidden')) return;

        programmaticUntil = Date.now() + 900;
        pickMap.setView([lat, lng], 17);
        placePick(lat, lng);
        followMe = true;   // our own zoom must not switch the follow off
        mapStatus.textContent = 'الدبوس على مكانك. اسحبه لو عايز تظبطه.';

        const name = await lookupPlaceName(lat, lng);
        if (!placeInput.value.trim() || placeNameAuto) {
            placeInput.value = name || (lat.toFixed(5) + ', ' + lng.toFixed(5));
            placeNameAuto = true;
        }
    } catch (err) {
        mapStatus.textContent = 'الموقع مش متاح';
    }
}

// The map's own "my location" button, Google-Maps style: recentre on him and redraw the
// blue dot. It does not touch the pin, which stays where he put it.
async function locateMe() {
    if (!pickMap) return;
    if (mapLocateBtn) mapLocateBtn.classList.add('busy');
    try {
        const pos = await getCurrentPositionOnce(8000);
        userCoords = pos.coords;
        updatePositionLayer(pos);
        programmaticUntil = Date.now() + 900;
        pickMap.setView(
            [pos.coords.latitude, pos.coords.longitude],
            Math.max(pickMap.getZoom(), 16)
        );
        followMe = true;
        if (mapStatus.textContent === 'الموقع مش متاح') {
            mapStatus.textContent = 'دوس على الخريطة تحط الدبوس، واسحبه لو عايز تظبطه.';
        }
    } catch (err) {
        mapStatus.textContent = 'الموقع مش متاح';
    } finally {
        if (mapLocateBtn) mapLocateBtn.classList.remove('busy');
    }
}

function closeMapPicker() {
    mapModal.classList.add('hidden');
    stopPositionWatch();
}

async function lookupPlaceName(lat, lng) {
    try {
        const url = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&lat=' + lat.toFixed(6) + '&lon=' + lng.toFixed(6);
        const res = await fetch(url, { headers: { Accept: 'application/json' } });
        if (!res.ok) return '';
        const data = await res.json();
        const a = (data && data.address) || {};
        const first = data.name || a.amenity || a.building || a.road || a.neighbourhood || a.suburb || a.city || a.town || a.village || '';
        const second = a.suburb || a.neighbourhood || a.city || a.town || a.village || a.state || '';
        if (first && second && first !== second) return first + ', ' + second;
        return first || second || '';
    } catch (err) {
        return '';
    }
}

if (pickOnMapBtn) {
    pickOnMapBtn.addEventListener('click', openMapPicker);
}
if (mapLocateBtn) {
    mapLocateBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        locateMe();
    });
}

if (mapCancelBtn) {
    mapCancelBtn.addEventListener('click', closeMapPicker);
}
if (mapConfirmBtn) {
    mapConfirmBtn.addEventListener('click', async () => {
        if (!pickMarker) {
            mapStatus.textContent = 'دوس على الخريطة الأول تحط الدبوس.';
            return;
        }

        const p = pickMarker.getLatLng();
        latInput.value = p.lat.toFixed(6);
        lngInput.value = p.lng.toFixed(6);

        if (!placeInput.value.trim() || placeNameAuto) {
            mapConfirmBtn.disabled = true;
            mapStatus.textContent = 'بدور على اسم المكان...';
            const name = await lookupPlaceName(p.lat, p.lng);
            placeInput.value = name || (p.lat.toFixed(5) + ', ' + p.lng.toFixed(5));
            placeNameAuto = false;
            mapConfirmBtn.disabled = false;
        }

        closeMapPicker();
        showBanner('المكان اتحدد: ' + latInput.value + ', ' + lngInput.value);
    });
}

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
        showBanner('الملف ده مش JSON سليم');
        return;
    }
    const list = Array.isArray(parsed) ? parsed : parsed && parsed.tasks;
    if (!Array.isArray(list)) {
        showBanner('مفيش مهام في الملف ده');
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
    if (btn) btn.textContent = theme === 'light' ? 'ليلي' : 'نهاري';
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
            new Notification('ميمورا - تذكير', { body: task.title });
        }
    });
    updateStats();
}, 30000);

async function init() {
    // A snooze only makes sense while that version is still ahead of us.
    const pendingSnooze = readSnooze();
    if (pendingSnooze && APP_VERSION && !versionIsNewer(pendingSnooze.version, APP_VERSION)) {
        clearSnooze();
    }
    checkForUpdates();
    setInterval(() => {
        if (document.hidden) return;
        checkForUpdates();
    }, UPDATE_RECHECK_MS);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) checkForUpdates();
    });
    window.addEventListener('focus', () => checkForUpdates());
    checkWebState();
    setInterval(checkWebState, 60000);
    if (webClosedRetry) webClosedRetry.addEventListener('click', () => checkWebState());
    if (usbLogRefresh) usbLogRefresh.addEventListener('click', () => loadUsbAccessLog());

    // 1. A stored session wins.
    if (authToken) {
        showLoadingView();
        try {
            const data = await api('/api/auth/me');
            await loadTasks();
            showAppView(data.user);
            updateNotificationUI();
            requestPermissions();
            return;
        } catch {
            authToken = '';
            localStorage.removeItem(TOKEN_KEY);
        }
    }

    // 2. No session: if this phone is bound to an account, go straight in.
    if (localStorage.getItem(SIGNED_OUT_KEY) !== '1') {
        showLoadingView();
        try {
            const auto = await api('/api/auth/auto', { method: 'POST' });
            if (auto && auto.token) {
                authToken = auto.token;
                localStorage.setItem(TOKEN_KEY, authToken);
                rememberDeviceToken(auto);
                await loadTasks();
                showAppView(auto.user);
                updateNotificationUI();
                requestPermissions();
                return;
            }
        } catch {
            // Not bound, or the server is unreachable: fall through to the entry screen.
        }
    }

    // 3. Ask: guest, or sign in.
    showAuthView();
}

if (guestBtn) {
    guestBtn.addEventListener('click', openGuestName);
}

if (guestNameForm) {
    guestNameForm.addEventListener('submit', (event) => {
        event.preventDefault();
        submitGuestName();
    });
}

if (guestNameCancel) {
    guestNameCancel.addEventListener('click', closeGuestName);
}

init();

// boot.js watches this: if it never appears, the bundle that was just applied is rolled
// back on the next start.
window.__memoraBooted = true;

// ---- Devices waiting for his approval -------------------------------------------------
// A laptop that opens Memora Control waits here. He taps "أنا هو" on the phone, types his
// own username and password, and the laptop goes in. "مش أنا" blocks that laptop for good.
let devicePollTimer = null;
let deviceBusy = false;
let deviceShowing = null;

function deviceModalEls() {
    return {
        modal: document.getElementById('device-modal'),
        text: document.getElementById('device-modal-text'),
        cred: document.getElementById('device-cred'),
        itsme: document.getElementById('device-itsme'),
        deny: document.getElementById('device-deny')
    };
}

// Every answer on this card goes through here, so the card always says what happened
// instead of looking dead.
function deviceStatus(text, isError) {
    const el = deviceModalEls();
    if (!el.text) return;
    el.text.textContent = text;
    el.text.classList.toggle('error', Boolean(isError));
}

function deviceLock(on) {
    const el = deviceModalEls();
    if (el.itsme) el.itsme.disabled = Boolean(on);
    if (el.deny) el.deny.disabled = Boolean(on);
}

// The server's own words when it gives them, otherwise something he can act on.
function deviceErrorText(err) {
    const raw = String((err && err.message) || '').trim();
    const known = {
        'Admin access required': 'الحساب اللي فاتح التطبيق مش المالك. سجّل دخول بحسابك الأساسي وجرّب تاني.',
        'Unauthorized': 'الجلسة خلصت. سجّل دخول تاني وجرّب.',
        'deviceId مطلوب': 'الطلب ده مش موجود خلاص. استنى لما اللابتوب يطلب الدخول تاني.'
    };
    if (known[raw]) return known[raw];
    if (raw) return raw;
    return 'حصلت مشكلة ومش عارف سببها. جرّب تاني.';
}

// A promise that can never leave the button waiting forever.
function deviceDeadline(promise, ms) {
    return new Promise((resolve, reject) => {
        let done = false;
        const timer = setTimeout(() => {
            if (done) return;
            done = true;
            reject(new Error('السيرفر اتأخر في الرد. اتأكد إن السيرفر شغال وجرّب تاني.'));
        }, ms);
        promise.then(
            (value) => { if (!done) { done = true; clearTimeout(timer); resolve(value); } },
            (err) => { if (!done) { done = true; clearTimeout(timer); reject(err); } }
        );
    });
}

function showDeviceModal(device) {
    const el = deviceModalEls();
    if (!el.modal || deviceShowing === device.deviceId) return;
    deviceShowing = device.deviceId;
    deviceName = device.name || '';
    deviceBusy = false;
    deviceLock(false);
    if (deviceUndoTimer) { clearTimeout(deviceUndoTimer); deviceUndoTimer = null; }
    deviceUndoId = '';
    if (el.itsme) el.itsme.classList.remove('hidden');
    const tech = [device.host || '', device.user || '', device.ip || ''].filter(Boolean).join(' · ');
    const when = device.createdAt ? new Date(device.createdAt).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }) : '';
    deviceWho = `فيه حد عايز يدخل على Memora Control\n${device.name || 'لابتوب'}`
        + (tech ? `\n${tech}${when ? ' · ' + when : ''}` : (when ? `\n${when}` : ''));
    renderDeviceState('pending');
    el.modal.classList.remove('hidden');
}

function hideDeviceModal() {
    const el = deviceModalEls();
    if (el.modal) el.modal.classList.add('hidden');
    deviceShowing = null;
}

async function pollPendingDevices() {
    if (deviceBusy || guestMode || !authToken) return;
    const el = deviceModalEls();
    if (!el.modal) return;
    if (!el.modal.classList.contains('hidden')) return;
    try {
        const data = await deviceDeadline(api('/api/admin/devices'), 12000);
        const pending = (data && data.pending) || [];
        setPendingDevicesLine(pending.length ? `فيه ${pending.length} جهاز مستني الموافقة.` : 'مفيش أجهزة مستنية الموافقة.', false);
        if (pending.length) showDeviceModal(pending[0]);
    } catch (err) {
        // Silence here cost an hour: if the poll is refused or the network is down, say it.
        setPendingDevicesLine('مش قادر أسأل السيرفر عن الأجهزة المستنية: ' + deviceErrorText(err), true);
    }
}

async function approveDevice() {
    const el = deviceModalEls();
    if (!el.modal || deviceBusy) return;
    if (!deviceShowing) {
        deviceStatus('الطلب ده مش موجود خلاص. استنى لما اللابتوب يطلب الدخول تاني.', true);
        return;
    }
    deviceBusy = true;
    deviceLock(true);
    deviceStatus('بندخّل اللابتوب…', false);
    try {
        const answer = await deviceDeadline(api('/api/admin/devices/approve', {
            method: 'POST',
            body: JSON.stringify({ deviceId: deviceShowing })
        }), 15000);
        if (answer && answer.ok === false) throw new Error(answer.error || '');
        deviceShowing = null;
        deviceState = 'pending';
        deviceStatus('تم الدخول. اللابتوب دخل ميمورا.', false);
        setTimeout(hideDeviceModal, 1400);
        if (typeof loadPendingDevices === 'function') setTimeout(loadPendingDevices, 600);
    } catch (err) {
        deviceStatus(deviceErrorText(err), true);
    } finally {
        deviceBusy = false;
        deviceLock(false);
    }
}

// Refusing a laptop is a real block, but a mistap must never be a dead end: the card keeps
// a «تراجع» button for a few seconds, and the panel lists every refused laptop with a way
// to lift it whenever he wants.
let deviceState = 'pending';   // pending | form | confirm | refused
let deviceName = '';
let deviceWho = '';
let deviceUndoId = '';
let deviceUndoTimer = null;
let deviceUndoWindow = 20000;

function renderDeviceState(state) {
    const el = deviceModalEls();
    if (!el.modal) return;
    deviceState = state;
    el.deny.classList.remove('hidden');
    el.deny.classList.remove('danger');
    el.itsme.classList.remove('danger');
    if (state === 'pending') {
        el.cred.classList.add('hidden');
        el.itsme.textContent = 'ادخل';
        el.deny.textContent = 'مش أنا';
        if (deviceShowing) {
            const ask = 'لو ده إنت، دوس «ادخل» واللابتوب هيدخل على طول. لو مش إنت، دوس «مش أنا».';
            deviceStatus(deviceWho ? deviceWho + '\n' + ask : ask, false);
        }
        return;
    }
    // There is no password step on this card any more: the phone is already signed in as him.
    if (state === 'form') {
        el.cred.classList.remove('hidden');
        el.itsme.textContent = 'ادخل';
        el.deny.textContent = 'مش أنا';
        deviceStatus('اكتب اسم المستخدم والباسورد اللي بتدخل بيهم على ميمورا.', false);
        return;
    }
    if (state === 'confirm') {
        el.cred.classList.add('hidden');
        el.itsme.textContent = 'رجوع';
        el.deny.textContent = 'متأكد؟ ارفض';
        el.deny.classList.add('danger');
        deviceStatus('الرفض بيمنع اللابتوب ده من الدخول. متأكد؟', true);
        return;
    }
    // refused
    el.cred.classList.add('hidden');
    el.itsme.textContent = 'تراجع';
    el.deny.classList.add('hidden');
}

function startUndoWindow(deviceId) {
    deviceUndoId = deviceId;
    if (deviceUndoTimer) clearTimeout(deviceUndoTimer);
    deviceUndoTimer = setTimeout(() => {
        deviceUndoTimer = null;
        deviceUndoId = '';
        hideDeviceModal();
    }, deviceUndoWindow);
    deviceStatus('اللابتوب ده اترفض. لو ده بالغلط، دوس «تراجع» خلال ٢٠ ثانية، أو افتح لوحة التحكم وافك الحظر في أي وقت.', true);
}

async function denyDevice() {
    const el = deviceModalEls();
    if (!el.modal || deviceBusy) return;
    if (!deviceShowing) {
        deviceStatus('الطلب ده مش موجود خلاص.', true);
        return;
    }
    if (deviceState !== 'confirm') {
        renderDeviceState('confirm');
        return;
    }
    const deniedId = deviceShowing;
    deviceBusy = true;
    deviceLock(true);
    deviceStatus('بأرفض اللابتوب ده…', false);
    try {
        const answer = await deviceDeadline(api('/api/admin/devices/deny', {
            method: 'POST',
            body: JSON.stringify({ deviceId: deniedId })
        }), 15000);
        if (answer && answer.ok === false) throw new Error(answer.error || '');
        deviceShowing = null;
        renderDeviceState('refused');
        startUndoWindow(deniedId);
        loadBlockedDevices();
    } catch (err) {
        renderDeviceState('pending');
        deviceStatus(deviceErrorText(err), true);
    } finally {
        deviceBusy = false;
        deviceLock(false);
    }
}

async function undoDeny() {
    const el = deviceModalEls();
    if (!el.modal || deviceBusy) return;
    const deviceId = deviceUndoId;
    if (!deviceId) {
        deviceStatus('الوقت خلص. افتح لوحة التحكم وافك الحظر من «الأجهزة المرفوضة».', true);
        return;
    }
    deviceBusy = true;
    deviceLock(true);
    deviceStatus('بفك الحظر…', false);
    try {
        const answer = await deviceDeadline(api('/api/admin/devices/unblock', {
            method: 'POST',
            body: JSON.stringify({ deviceId })
        }), 15000);
        if (answer && answer.ok === false) throw new Error(answer.error || '');
        if (deviceUndoTimer) { clearTimeout(deviceUndoTimer); deviceUndoTimer = null; }
        deviceUndoId = '';
        deviceStatus('اتفك الحظر. اقفل ميمورا كنترول على اللابتوب وافتحه تاني، وهيطلب يدخل من جديد.', false);
        loadBlockedDevices();
        setTimeout(hideDeviceModal, 5000);
    } catch (err) {
        deviceStatus(deviceErrorText(err), true);
    } finally {
        deviceBusy = false;
        deviceLock(false);
    }
}

// Every laptop he refused, with the way back.
function setPendingDevicesLine(text, isError) {
    const el = document.getElementById('pending-devices-msg');
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('error', Boolean(isError));
}

// «أجهزة مستنية الموافقة»: always on screen, even when it is empty, so a request that never
// arrives is as visible as one that does.
async function loadPendingDevices() {
    const list = document.getElementById('pending-devices-list');
    if (!list) return;
    setPendingDevicesLine('بنسأل السيرفر…', false);
    try {
        const data = await deviceDeadline(api('/api/admin/devices'), 12000);
        const pending = (data && data.pending) || [];
        list.innerHTML = '';
        if (!pending.length) {
            list.innerHTML = '<div class="empty">مفيش أجهزة مستنية الموافقة دلوقتي.</div>';
            setPendingDevicesLine('السيرفر رد: مفيش أجهزة مستنية.', false);
            return;
        }
        pending.forEach((d) => {
            const row = document.createElement('div');
            row.className = 'usb-log-row';
            const bits = [d.name || 'لابتوب', d.host || '', d.user || '', d.ip || ''].filter(Boolean);
            const when = d.createdAt ? new Date(d.createdAt).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }) : '';
            row.textContent = bits.join(' · ') + (when ? ' · ' + when : '');
            list.appendChild(row);
        });
        setPendingDevicesLine(`فيه ${pending.length} جهاز مستني الموافقة.`, false);
        showDeviceModal(pending[0]);
    } catch (err) {
        list.innerHTML = '';
        setPendingDevicesLine('مش قادر أجيب الأجهزة المستنية: ' + deviceErrorText(err), true);
    }
}

async function loadBlockedDevices() {
    const list = document.getElementById('blocked-devices-list');
    if (!list) return;
    try {
        const data = await api('/api/admin/devices');
        const blocked = (data && data.blocked) || [];
        if (!blocked.length) {
            list.innerHTML = '<div class="empty">مفيش أجهزة مرفوضة.</div>';
            return;
        }
        list.innerHTML = '';
        blocked.forEach((deviceId) => {
            const row = document.createElement('div');
            row.className = 'usb-log-row';
            const who = document.createElement('div');
            const name = document.createElement('div');
            name.className = 'who';
            name.textContent = 'لابتوب مرفوض';
            const meta = document.createElement('div');
            meta.className = 'meta';
            meta.textContent = String(deviceId);
            who.appendChild(name);
            who.appendChild(meta);
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn-secondary';
            btn.textContent = 'افك الحظر';
            btn.addEventListener('click', async () => {
                btn.disabled = true;
                try {
                    await api('/api/admin/devices/unblock', { method: 'POST', body: JSON.stringify({ deviceId }) });
                    btn.textContent = 'اتفك';
                    setTimeout(loadBlockedDevices, 600);
                } catch (err) {
                    btn.disabled = false;
                    btn.textContent = 'جرّب تاني';
                }
            });
            row.appendChild(who);
            row.appendChild(btn);
            list.appendChild(row);
        });
    } catch (err) {
        list.innerHTML = '<div class="empty">مش قادر أجيب قائمة الأجهزة المرفوضة.</div>';
    }
}

(function wireDeviceModal() {
    const el = deviceModalEls();
    if (!el.modal) return;
    el.itsme.addEventListener('click', () => {
        if (deviceBusy) return;
        // One tap on the phone is the whole approval. The form is only reached if the server
        // ever answers that it needs credentials.
        if (deviceState === 'pending') { approveDevice(); return; }
        if (deviceState === 'form') { approveDevice(); return; }
        if (deviceState === 'confirm') { renderDeviceState(deviceShowing ? 'pending' : 'refused'); return; }
        if (deviceState === 'refused') { undoDeny(); return; }
    });
    el.deny.addEventListener('click', denyDevice);
    const blockedRefresh = document.getElementById('blocked-devices-refresh');
    if (blockedRefresh) blockedRefresh.addEventListener('click', loadBlockedDevices);
    const pendingRefresh = document.getElementById('pending-devices-refresh');
    if (pendingRefresh) pendingRefresh.addEventListener('click', loadPendingDevices);
    devicePollTimer = setInterval(pollPendingDevices, 8000);
    setTimeout(pollPendingDevices, 2500);
})();

/* ---------------------------------------------------------------
   Coding, the little one in the corner. Decoration: he reads nothing from
   the app and changes nothing in it. The frames are the Family pet app's
   art, cut at the waist so the laptop and his hands fill the white badge
   and the legs are left off.
   --------------------------------------------------------------- */
(function cornerMascot() {
    const box = document.getElementById('corner-mascot');
    const img = document.getElementById('corner-mascot-img');
    if (!box || !img) return;

    const TYPE_FRAME_MS = 300;
    const THINK_PAUSE_MS = 1500;
    const REACTION_FRAME_MS = 400;
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // The pet app's frames, inlined so the corner works however the page was loaded: the
    // APK, an interface bundle downloaded by boot.js, or the page served from the phone.
    const FRAMES = {
        idle_0: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHQAAAB0CAYAAABUmhYnAAADY0lEQVR4nO3cO2gUURTG8aNYWImVxMYiQrBYRERELawlaIpILGJqsRV8pDGE2MQHaCnWUXymiCIWVhZGgliELWTBEGwSrMQqnVYLzs1kJpOZ3Xvmm/+vm53X3f1ycua1awYAAACo2RV7ANu1b//A35j7//N7vRaf1e7YA0C1CFQMgYpx2xeGTk5E7Zl5OktzLj87KlQMgYohUDF7Yg+gKzzPHBg8Fmkk27Pe+ZgYr5fzVCpUDIGKIVAxbnpoaHXpdan1W2dGMue3Py+U2r5XVKgYAhVDoGLc9tCy8nrkoXcPEtM/z1/v5XD6hgoVQ6BiCFQMgYohUDEEKoZAxbi4h2cW/7nbsrgfip4gUDEEKsbttdzZ72uJ6SsHkvOf/Mpe//H03cz5V6dvFdr+5JGD2Tt0ggoVQ6BiCFSM2x4aKtozV58/yl4h6KHh9vN6sFdUqBgCFUOgYlxcfzTjWm5VqFAxBCqGQMW4+L+fJuypH2ZGE/OHWq1C2+u024XWD5c/NzWfmPbSM0NUqBgCFUOgYtxey03pUYXOU8MemDc/7Kl16ZkhKlQMgYohUDG16AtpwvPUlfmpUtsbHJ1JTNelZ4aoUDEEKoZAxbjpE9wPrYbbCws7MTw+uaP13j+brXgk8bj4qzIrX6HD45PW/vZpR+u2jp8tHSoV2geH7z/d9NqPG5cjjKR/ZA+K0sLMel2FZKBpob06vTdzvgq5QLcKc2xxI3c5BXKBdnUrMi1MZbKBji1uNC5MM8FA/z+KzQpT9WhXLlCz/LBUwzQTDdRs69CUwzQTDtRsc3jqYZqJB9pE8oF2q7IJ1WnWgEDNmhOmmdDdFrO4t8+83G1xMQgzbnBXxe3ts5GJm7GHkGlh7l7sIaRqRA9tEgIVQ6Bi3PbQ0JuXd6Lu/+Kl21H3v11UqBgCFUOgYmrTQ0MXlh9Wur23R69Vur1YqFAxlVVo3S/dlVX2/Vd16ZAKFVPbHvp1/kuh5demX/RoJL5QoWJ6VqF5v3kQ/qaBmljvnwoVU9seemL0VLEVCi5f1/NSKlQMgYohUDG17aF17XG9RoWK6dujh+G1Tu9P9ZUVPhXYr8c8qVAxBCqGQMVEO8pd6SzH2rU0KlQMgYohUDEuvgJnVv9nkrx8nZAKFUOgYggUAAAAgHP/AFY4yrLwzlKrAAAAAElFTkSuQmCC',
        idle_1: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHQAAAB0CAYAAABUmhYnAAADYElEQVR4nO3bP2gTYRjH8UdRdBInaReHCqVDEHEQdHCWoh0qVaidxVXwTxZLqEv9AzqKcxX/dqgiHZwcLHRwKBkkYCkuLU7i1E2ngHmb3vVyd3mf/O772S6Xu3uTX588d+9dzQAAAAAAAAAzs32xB7BXR44O/Y15/D+/twbiu9ofewAoFoGKIVAxbvvC6JmZqD0zTWt1weV3R4WKIVAxBCrmQOwBtIXXmUMjpyKNZG+2Wp87xuvlOpUKFUOgYghUjJseGtpYfZdr+9q5icT1za9LufbvFRUqhkDFEKgYtz00r7Qeefzj447lnxdvlTmcvqFCxRCoGAIVQ6BiCFQMgYohUDEu7uGZxX/uNi/uh6IUBCqGQMW4ncud/77ZsXz9WOf657+St3/WeJC4/kbjbqb918eGkw/oBBUqhkDFEKgYtz00lLVnbrx6mrxB0EPD/af1YK+oUDEEKoZAxbiYfzRjLrcoVKgYAhVDoGJc/O53E/bU5bnJjvWjtVqm/bWazUzbh++/MLvYseylZ4aoUDEEKoZAxbidy+3SozJdp4Y9MG192FMHpWeGqFAxBCqGQMW47Qve53a99lS3J0W9GJ+u97Tdp5fzBY8kHpd/ZWbZK3R8um7Nb196Olbt9PnMoVKhEZx49GLHaz9uX4swkv5xE2jRPbNbmO3Xiwg1HK+XipU8y+0W5tuzhxPXq5ALdLcwp1a2U9+nQC7QtnZFdgtTmWygUyvblQvTTDDQ/094ksJUPduVC9QsPSzVMM1EAzXbPTTlMM2EAzXbGZ56mGbigVaRfKDtqqxCdZpVIFCz6oRp5uhuSxFzuTFvn3mZy3UxCDP/N7TTeAm0Ej+5VUKgYghUDIGKcfPEQmhi5k7sISRaWngYewhdUaFiCFQMgYpx20ND79/cj3r8y1fuRT3+XlGhYghUDIGKGZgeGhpuXC11/5uN16XuvyxUqJjCKnTQb3/llffzF3X7jQoVM7A9dFB7XNmoUDGlVej64mzi+pHJubIO7UKsz0+FihnYHnpp7Umu7T+cvFnQSHyhQsW4rdDwiYCDdqhjeXmst2dwd9tf1vF4RYWKIVAxBCqmb4/vh3Od3p/qyyvsuf36VwkqVAyBiiFQMdGuQ9dba7EOLY0KFUOgYggUAAAAgHP/AItZyJKoh6F8AAAAAElFTkSuQmCC',
        idle_2: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHQAAAB0CAYAAABUmhYnAAADZ0lEQVR4nO3cP2jUYBjH8UdxcBInaReHCsXhEBERdXCWoh0qVaidxVXwzy2Woy71D+gozlX826GKODg5WCniUG6QA0txaXESp246HZi3adJr0nuf/PL9bHe5JO/dr0+fJG/uzAAAAAA1u2IPYKv27R/4G3P/f36vVeKz2h17ACgXgYohUDFu+8LwicmoPTNPZ3HW5WdHhYohUDEEKmZP7AF0heeZA0NHI41ka9Y6HxPj9XKeSoWKIVAxBCrGTQ8NrSy+LrR+4/Ro5vL25/lC2/eKChVDoGIIVIzbHlpUXo88+O5B4vHPc9d3cjh9Q4WKIVAxBCqGQMUQqBgCFUOgYlzM4ZnFv++2KOZDsSMIVAyBinF7LXfm+2ri8ZUDyeVPfmWv/7h1N3P51datnrbfPDyYvUMnqFAxBCqGQMW47aGhXnvmyvNH2SsEPTTcfl4P9ooKFUOgYghUjIvrj2Zcyy0LFSqGQMUQqBgX//fThD31w/RYYvlwo9HT9jrtdk/rh68/OzWXeOylZ4aoUDEEKoZAxbi9lpvSo3o6Tw17YN7ysKdWpWeGqFAxBCqGQMVUoi+kCc9Tl+emCm1vaGw68bgqPTNEhYohUDEEKsZNn2A+tBxuLyxsx8hEc1vrvX82U/JI4nHxV2VWvEJHJprW/vZpW+s2jp0pHCoV2geH7j/d8NyPG5cjjKR/ZA+K0sLMel6FZKBpob06tTdzuQq5QDcLc3xhPfd1CuQC7epWZFqYymQDHV9Yr12YZoKB/n8UmxWm6tGuXKBm+WGphmkmGqjZ5qEph2kmHKjZxvDUwzQTD7SO5APtVmUdqtOsBoGa1SdMM6HZFrO402deZltcDMKMCe6yuJ0+G528GXsImeZn78UeQqpa9NA6IVAxBCrGbQ8NvXl5J+r+L1y8HXX/W0WFiiFQMQQqpjI9NHR+6WGh9d8euVbSSHyhQsWUVqFVv3RXVNH3X9alQypUTGV76Ne5L4XWH2xdyly+2npRaPuxUKFidqxC837zIPxNAzWx3j8VKqayPfT42MlSt6dyXkqFiiFQMQQqprI9VKXnlY0KFdO3Ww/Da53e7+orKrwrsF+3eVKhYghUDIGKiXaUu9xZirVraVSoGAIVQ6BiXHwFzqz69yR5+TohFSqGQMUQKAAAAADn/gHg38sYozIkHQAAAABJRU5ErkJggg==',
        blink: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHQAAAB0CAYAAABUmhYnAAADjUlEQVR4nO3csWsTURwH8J/SQaSUTpKpQ5ROGUIGQQcnh1CkQ6EOrXQS8Q+w0KlDp4L9ExyKaBGUDEVKhuLg0EqREiR0CLSIU3AqkqGbTgfey/VeXu7dvd998/1sl7vcveTbX3/3rtcTISIiIiJCcyP0AEY1M1v5G/L4fy77pfiuboYeAPnFQMEwUDBq+8L8/WdBe6ZN7+Sdyu+OFQqGgYJhoGCmQg8gYs4zK9V6oJGMpt87jI1XyzyVFQqGgYJhoGDU9FDTz5NPmd5fe7iYur57tJ9p/1qxQsEwUDAMFIzaHpqVrUfOfd6JLf968irP4RSGFQqGgYJhoGAYKBgGCoaBgmGgYNTOQ0/frMWWG8/fOm1v1f8R37/jeKpLW27HKwgrFAwDBcNAwai4D0Zk+J6i9tZSqKGMpLnZii3zniLKBQMFw0DBqJ2HvjybCz2EUmKFgmGgYBgoGLU99MvTmaDH73W7seX5Wi22XP1Q5GhGxwoFw0DBMFAwKq4/JrFd2zV7mo2tJ9q213rt1sQKBcNAwTBQMGrnoQk9yum5RWYPtK03e2pZeqaJFQqGgYJhoGBK0ReSmPPUi9Zmpv2Z99mWpWeaWKFgGCgYBgpGbZ8I/Yx5G609Vu2FhXEsrGyM9b6DvW3PIwlH5U+ZiHuFLqxsSPf061jHqjUeOYfKCg3g7uv3Q6+dr68GGElx1ATqu2cmhRm97iNUc7xaKhbyLDcpzI8PbqWuRwEX6HVhLh9fWbdDABdoJKrIpDCReeuh2uaNy8dXhYaZ9fP76sFwFfr/CU9amKhnu3CBitjDQg1TBDRQketDQw5TJMd5aL3p9vzZTnvHvpGj8/XV2NlsnmFq+LwiwBU6qeADjaoS/VdtBD5QkckJU0TRtdysDva2+eczAQpUBCuYcakNdPqO23+XFW3wO/3O/FAmoodOEgYKhoGCUdtD7zWaoYeQqtNmD6UCMFAwDBSM2h7av+jEluv7j2PLncXDXI9f9PF8YYWCYaBgGCgYtT3UZOthvnteWXqmiRUKhoGCYaBgStNDXZk91fS99S11/dTuwOdwCsMKBcNAwTBQMDA91HXeaH7woXnsLuehpEBuFdp6cdtp+2o7p4GMKOuVIS2flxUKhoGCYaBgvPXQrM+Itxlc9n3uztn0bMXr/vJ6rhErFAwDBcNAwah4Pp2IvuccueKz/igXDBQMAyUiIiIiIuX+Adub3inv3WexAAAAAElFTkSuQmCC',
        happy_0: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHQAAAB0CAYAAABUmhYnAAADi0lEQVR4nO3csWsTURwH8J/SQaRIJ4mLQ5TikCFkEHRwcghFOhS6tMVJ/AssZOrQKWD/BIci2kXJUKRk6ORgpUgJkqEEWsTF4FQkQzedDnwv17u83Lt7v/vm+9kud7l7ybe//u5dkhMhIiIiIkJzLfQAJnVrofI35PH/XAxL8V5dDz0A8ouBgmGgYNT2hcWHG0F7ZprB8TuV7x0rFAwDBcNAwcyFHkDEnmdWqvVAI5nMcHBojFfLPJUVCoaBgmGgYNT0UNuP44+Znl97vJy4vv9lP9P+tWKFgmGgYBgoGLU9NKu0Hnn3046x/PPZqzyHUxhWKBgGCoaBgmGgYBgoGAYKhoGCUTsPPXnz3FhuvHjrtH2q4Xdz/47jqa5sux2vIKxQMAwUDAMFo+J7MCLhf7uSFb9TRLlgoGAYKBi181Bb+/SX0/atB3cK3Z8WrFAwDBQMAwWjYu4kMj4PPe9shRqKiIgM+n1jebFWM5bta7mch1IuGCgYBgpGxf/9OHZP7W6vGOvtnmaze6DNfn7a9s2tjrGspWfaWKFgGCgYBgpG7bXcmB7l9HlpWo8s6zwzDSsUDAMFw0DBlKIvxPF97besPdPGCgXDQMEwUDBq+4T27+lq7bFqLyxMY2mtNdXzDvbankcSjsq/MhH3Cl1aa0n/5PNUx6o1njiHygoN4N7r92OPnW2uBxhJcdQE6rtnxoUZPe4jVHu8WioW8iw3LswPj24krkcBF+hVYa4eXaZuhwAu0EhUkXFhIvPWQ7XNG1ePLgsNM+vr99WD4Sr0/xOepDBRz3bhAhVJDws1TBHQQEWuDg05TJEc56H1ptv9Z3vdnfSNHJ1trhtns3mGqeH1igBX6KyCDzSqSvR/tRH4QEVmJ0wRRddyszrYa/PjMwEKVAQrmGmpDXT+dvKvy0Ib/U7+tVooM9FDZwkDBcNAwajtofcbzdBDSNTrsodSARgoGAYKRm0PHZ73jOX6/lNjubd8mOvxiz6eL6xQMAwUDAMFo7aH2tJ6mO+eV5aeaWOFgmGgYBgomNL0UFd2T7V963xNXD+3O/I5nMKwQsEwUDAMFAxMD3WdN9ovfGweu8t5KCmQW4V2Xt502r7azWkgE8p6ZUjL62WFgmGgYBgoGG89NOs94tOMLoY+d+dsfqHidX953deIFQqGgYJhoGBU3J9ORN99jlzxXn+UCwYKhoESEREREZFy/wBNO+TefdvjKgAAAABJRU5ErkJggg==',
        happy_1: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHQAAAB0CAYAAABUmhYnAAADb0lEQVR4nO3csWsTYRjH8UfpICLSSeriUKU4ZCgdBB2cHEqRDoWCtOIk/gVWOnXoVLR/goOIiqBkKCIZOjlYKVKCZJBCi7gYnIp06KZTwHub3vWSu3uf/PL9bJdc7t7k1yfPvXfXmAEAAAAAAABmZmdiD+C0Lo6O/Y25/z8H7YH4rM7GHgCKRaBiCFSM274wceN+1J6ZZXf7lcvPjgoVQ6BiCFTMSOwBdITzzLHxyUgjOZ327mZivF7mqVSoGAIVQ6Bi3PTQ0I/t9329vnZrNvX51ueNvrbvFRUqhkDFEKgYtz20X1k98sqH9cTyz7uPyxxOZahQMQQqhkDFEKgYAhVDoGIIVIzbeejO8weJ5amHL3Otn6n9Lbn9nOMZn1vNt7+KUKFiCFQMgYpxcR+MWfz/XekX9xShFAQqhkDFuJ2Hhta+/8q1/vL1y5VuzwsqVAyBiiFQMS7mTmbH56H79ZVYQzEzs91WK7E8UasllsNzucxDUQoCFUOgYlx873cT9tTG6lzi+bCnhZ6uvM21vyer9xLLYQ+dXqknlr30zBAVKoZAxRCoGLfncrv0qEqvlw5KzwxRoWIIVAyBinHbF7zfY+S1p7o9KOrFzMJyT6/7+Gat4JHE4/KvzCx/hc4sLFtr51NP+6pN3c4dKhUawdVnr489tre0GGEk1ZE9KOoWZtrjKiQD7Rbau5vnUp9XIRfoSWHObx1lrqdALtCOTkV2C1OZm4Oioued81tHpYYZjtfLUa9chf5/FJsWpurRrlygZtlhqYZpJhqo2cmhKYdpVmAP9XjudW9pMXE0W2aY/b7/onqwbIUOK/lAO1Wp/lXbIR+o2fCEaVbg1Zawh0xO5/v92WZjPXulDDEvn/X7fovqoW5OLBRB6bpmr9wGeuFS+p3xsR3+bmWvFMFQ9NBhQqBiCFQMgYohUDEEKoZAxbidh16bmo49hFTNBvNQVIBAxRCoGLc9tL3fTCxPbtxJLDdnN0vdf9X7KwoVKoZAxRCoGLc9NJTVw4rueYPSM0NUqBgCFUOgYgamh+YV9tTQ1/qX1OdHXhwWOZzKUKFiZCo071GpzBsPUKFiCFQMgYoprZXUH53Ptf54o6SBVMTL+6VCxRCoGAIVU1gPLfs34g8P2kVuLrcLo2OFbq+s3zWiQsUQqBgCBQAAAODcP6OHz5TC0ElAAAAAAElFTkSuQmCC'
    };

    // He types: two keystrokes, the middle frame again, and every third pass he stops on
    // the first frame for a moment, as if he were reading what he just wrote.
    const TYPE_SEQ = ['idle_0', 'idle_1', 'idle_2', 'idle_1'];

    let seqIndex = 0;
    let passes = 0;
    let shown = 'idle_0';
    let reacting = false;
    let idleTimer = null;
    let blinkTimer = null;
    let reactTimer = null;
    let reactStep = null;
    let stepsLeft = 0;

    function show(name) {
        if (shown === name) return;
        shown = name;
        img.src = FRAMES[name];
    }

    function stepIdle() {
        idleTimer = null;
        if (reduce || reacting || document.hidden) return;
        seqIndex += 1;
        if (seqIndex >= TYPE_SEQ.length) {
            seqIndex = 0;
            passes += 1;
        }
        show(TYPE_SEQ[seqIndex]);
        const pause = seqIndex === 0 && passes % 3 === 0;
        idleTimer = setTimeout(stepIdle, pause ? THINK_PAUSE_MS : TYPE_FRAME_MS);
    }

    function startIdle() {
        if (reduce || idleTimer || reacting) return;
        idleTimer = setTimeout(stepIdle, TYPE_FRAME_MS);
    }

    function stopIdle() {
        if (!idleTimer) return;
        clearTimeout(idleTimer);
        idleTimer = null;
    }

    function scheduleBlink() {
        if (reduce) return;
        clearTimeout(blinkTimer);
        blinkTimer = setTimeout(() => {
            if (!reacting && !document.hidden) {
                show('blink');
                setTimeout(() => { if (!reacting) show(TYPE_SEQ[seqIndex]); }, 200);
            }
            scheduleBlink();
        }, 4000 + Math.random() * 6000);
    }

    function scheduleReact() {
        if (reduce) return;
        clearTimeout(reactTimer);
        reactTimer = setTimeout(() => {
            react();
            scheduleReact();
        }, 11000 + Math.random() * 11000);
    }

    function react() {
        if (document.hidden) return;
        reacting = true;
        stopIdle();
        clearTimeout(blinkTimer);
        clearInterval(reactStep);
        box.classList.add('is-laughing');
        stepsLeft = reduce ? 2 : 6;
        show('happy_0');
        reactStep = setInterval(() => {
            stepsLeft -= 1;
            if (stepsLeft <= 0) {
                clearInterval(reactStep);
                reactStep = null;
                reacting = false;
                box.classList.remove('is-laughing');
                show(TYPE_SEQ[seqIndex]);
                startIdle();
                scheduleBlink();
                return;
            }
            show(shown === 'happy_0' ? 'happy_1' : 'happy_0');
        }, REACTION_FRAME_MS);
    }

    box.addEventListener('click', () => {
        react();
        scheduleReact();
    });

    // Small handle for anything else on the page that wants a reaction out of him.
    window.memoraMascot = { laugh: react, react: react };

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            stopIdle();
            clearTimeout(blinkTimer);
            clearTimeout(reactTimer);
            return;
        }
        startIdle();
        scheduleBlink();
        scheduleReact();
    });

    show('idle_0');
    startIdle();
    scheduleBlink();
    scheduleReact();
})();

/* ---------------------------------------------------------------
   A join link (/join/CODE on the server) opens the app with ?invite=CODE,
   so the person he invited lands on the sign-up form with the code already
   in the box instead of typing it from the page.
   --------------------------------------------------------------- */
(function prefillInviteFromLink() {
    if (!inviteCode || !inviteForm) return;
    let code = '';
    try {
        const fromQuery = new URLSearchParams(window.location.search).get('invite');
        const fromHash = String(window.location.hash || '').replace(/^#/, '');
        code = String(fromQuery || (/^invite=/i.test(fromHash) ? decodeURIComponent(fromHash.slice(7)) : '') || '')
            .trim().toUpperCase();
    } catch (err) {
        return;
    }
    if (!code) return;
    // The link already carries the code, so the screen opens with it filled and submits:
    // one tap from the link and he is in.
    inviteCode.value = code;
    if (authInviteBtn) authInviteBtn.click();
    setTimeout(() => { if (inviteForm) inviteForm.requestSubmit(); }, 250);
})();
