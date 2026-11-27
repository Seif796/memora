const TOKEN_KEY = 'memora_auth_token';

// Auth elements
const authView = document.getElementById('auth-view');
const appView = document.getElementById('app-view');
const userBar = document.getElementById('user-bar');
const userGreeting = document.getElementById('user-greeting');
const signoutBtn = document.getElementById('signout-btn');

const phoneForm = document.getElementById('phone-form');
const authName = document.getElementById('auth-name');
const authPhone = document.getElementById('auth-phone');
const phoneError = document.getElementById('phone-error');
const sendOtpBtn = document.getElementById('send-otp-btn');

const otpForm = document.getElementById('otp-form');
const otpInfo = document.getElementById('otp-info');
const authOtp = document.getElementById('auth-otp');
const otpError = document.getElementById('otp-error');
const backPhoneBtn = document.getElementById('back-phone-btn');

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

let authToken = localStorage.getItem(TOKEN_KEY) || '';
let pendingPhone = '';
let tasks = [];
let currentFilter = 'all';
let userCoords = null;
let watchId = null;

async function api(path, options = {}) {
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (authToken) {
        headers.Authorization = `Bearer ${authToken}`;
    }

    const res = await fetch(path, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data.error || 'Server connection error');
    }
    return data;
}

function showAuthView() {
    authView.classList.remove('hidden');
    appView.classList.add('hidden');
    userBar.classList.add('hidden');
}

function showAppView(user) {
    authView.classList.add('hidden');
    appView.classList.remove('hidden');
    userBar.classList.remove('hidden');
    userGreeting.textContent = `Hi, ${user.name}`;
}

phoneForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    phoneError.classList.add('hidden');

    const phone = authPhone.value.trim();
    const name = authName.value.trim();
    if (!phone) return;

    sendOtpBtn.disabled = true;
    sendOtpBtn.textContent = 'Sending code...';

    try {
        await api('/api/auth/request-otp', {
            method: 'POST',
            body: JSON.stringify({ name, phone })
        });

        pendingPhone = phone;
        otpInfo.textContent = `A verification code has been sent on WhatsApp to ${phone}. Enter it below:`;
        phoneForm.classList.add('hidden');
        otpForm.classList.remove('hidden');
        authOtp.focus();
    } catch (err) {
        phoneError.textContent = err.message;
        phoneError.classList.remove('hidden');
    } finally {
        sendOtpBtn.disabled = false;
        sendOtpBtn.textContent = 'Send Code on WhatsApp';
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
            body: JSON.stringify({ phone: pendingPhone, code })
        });

        authToken = data.token;
        localStorage.setItem(TOKEN_KEY, authToken);

        phoneForm.reset();
        otpForm.reset();
        otpForm.classList.add('hidden');
        phoneForm.classList.remove('hidden');

        showAppView(data.user);
        await loadTasks();
        updateNotificationUI();
        requestPermissions();
    } catch (err) {
        otpError.textContent = err.message;
        otpError.classList.remove('hidden');
    }
});

backPhoneBtn.addEventListener('click', () => {
    otpForm.classList.add('hidden');
    phoneForm.classList.remove('hidden');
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
    if (!authToken) {
        showAuthView();
        return;
    }

    try {
        const data = await api('/api/auth/me');
        showAppView(data.user);
        await loadTasks();
        updateNotificationUI();
        requestPermissions();
    } catch {
        authToken = '';
        localStorage.removeItem(TOKEN_KEY);
        showAuthView();
    }
}

init();
