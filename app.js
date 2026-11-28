const TOKEN_KEY = 'memora_auth_token';
const API_URL_KEY = 'memora_api_url';

// Support optional ?server=https://...trycloudflare.com when hosted on GitHub Pages
const urlParams = new URLSearchParams(window.location.search);
if (urlParams.has('server')) {
    const customUrl = urlParams.get('server').trim().replace(/\/+$/, '');
    if (customUrl) {
        localStorage.setItem(API_URL_KEY, customUrl);
    } else {
        localStorage.removeItem(API_URL_KEY);
    }
}
const API_BASE = localStorage.getItem(API_URL_KEY) || '';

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

const taskList = document.getElementById('task-list');
const totalCount = document.getElementById('total-count');
const doneCount = document.getElementById('done-count');
const alertBox = document.getElementById('alert-box');

const enablePermsBtn = document.getElementById('enable-perms-btn');
const useMyLocBtn = document.getElementById('use-my-loc-btn');
const quickAddBtn = document.getElementById('quick-add-btn');
const filterBtns = document.querySelectorAll('.filter-btn');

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
let userCoords = null;
let watchId = null;

async function api(path, options = {}) {
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (authToken) {
        headers.Authorization = `Bearer ${authToken}`;
    }

    const isFileProtocol = window.location.protocol === 'file:';
    if (!isFileProtocol) {
        try {
            const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
            const contentType = res.headers.get('content-type') || '';
            if (contentType.includes('application/json')) {
                const data = await res.json();
                if (!res.ok) {
                    throw new Error(data.error || 'Request failed');
                }
                return data;
            }
            // Non-JSON response (e.g. Live Server 404/405) -> fall back to localStorage
        } catch (err) {
            if (err && err.message && err.message !== 'Failed to fetch') {
                throw err;
            }
        }
    }

    return localApi(path, options);
}

function localApi(path, options = {}) {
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

        if (!username || !email || phone.length < 10 || password.length < 4) {
            throw new Error('Please enter a valid username, email, phone number, and password (min 4 characters)');
        }
        if (users.some((u) => u.email === email)) {
            throw new Error('This email is already registered');
        }
        if (users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
            throw new Error('This username is already taken');
        }

        const user = { id: Date.now(), username, email, phone, password };
        users.push(user);
        localStorage.setItem('memora_local_users', JSON.stringify(users));

        const code = String(Math.floor(100000 + Math.random() * 900000));
        const otps = JSON.parse(localStorage.getItem('memora_local_otps') || '{}');
        otps[phone] = { userId: user.id, code };
        localStorage.setItem('memora_local_otps', JSON.stringify(otps));
        return { requiresOtp: true, phone };
    }

    if (method === 'POST' && path === '/api/auth/login') {
        const identifier = String(body.identifier || '').trim().toLowerCase();
        const password = String(body.password || '');
        const user = users.find(
            (u) => (u.email === identifier || u.username.toLowerCase() === identifier) && u.password === password
        );
        if (!user) throw new Error('Invalid email/username or password');

        const code = String(Math.floor(100000 + Math.random() * 900000));
        const otps = JSON.parse(localStorage.getItem('memora_local_otps') || '{}');
        otps[user.phone] = { userId: user.id, code };
        localStorage.setItem('memora_local_otps', JSON.stringify(otps));
        return { requiresOtp: true, phone: user.phone };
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
    adminToggleBtn.classList.toggle('hidden', user.role !== 'admin');
    adminPanel.classList.add('hidden');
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

async function loadAdminOverview() {
    try {
        const data = await api('/api/admin/overview');
        systemVersionBadge.textContent = `v${data.version.version}`;
        adminStats.textContent = `Users: ${data.users.length} | Tasks: ${data.tasks.length} | WhatsApp: ${data.whatsapp.status} | Telegram: ${data.telegramEnabled ? 'active' : 'off'}`;
        adminUsers.innerHTML = '';

        data.users.forEach((u) => {
            const row = document.createElement('div');
            row.className = 'admin-user-row';

            const info = document.createElement('span');
            info.textContent = `${u.username} (${u.email}) [${u.role}]`;

            row.append(info);
            if (u.id !== currentUser.id) {
                const del = document.createElement('button');
                del.type = 'button';
                del.className = 'btn-secondary';
                del.textContent = 'Remove';
                del.addEventListener('click', async () => {
                    await api(`/api/admin/users/${u.id}`, { method: 'DELETE' });
                    loadAdminOverview();
                });
                row.append(del);
            }
            adminUsers.append(row);
        });
    } catch (err) {
        showBanner(err.message);
    }
}

adminToggleBtn.addEventListener('click', () => {
    const willOpen = adminPanel.classList.contains('hidden');
    adminPanel.classList.toggle('hidden');
    if (willOpen) loadAdminOverview();
});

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
        authPhone.required = isSignup;

        authPassword.autocomplete = isSignup ? 'new-password' : 'current-password';
        authBtnLabel.textContent = isSignup ? 'Sign Up' : 'Log In';
        authError.classList.add('hidden');
    });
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

function renderTasks() {
    taskList.innerHTML = '';

    const filtered = tasks.filter((task) => {
        if (currentFilter === 'active') return !task.done;
        if (currentFilter === 'done') return task.done;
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

            const title = document.createElement('h2');
            title.textContent = task.title;

            const note = document.createElement('p');
            note.textContent = task.note || 'No extra notes';

            card.append(top, title, note);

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
                radius: parseInt(radiusInput.value, 10) || 200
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

async function init() {
    checkForUpdates();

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
