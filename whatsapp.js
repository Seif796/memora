const fs = require('node:fs');
const path = require('node:path');

let Client;
let LocalAuth;
try {
    ({ Client, LocalAuth } = require('whatsapp-web.js'));
} catch {
    Client = null;
    LocalAuth = null;
}

const state = {
    status: 'not_initialized', // not_initialized | waiting_for_pairing | ready | error
    pairingCode: null,
    client: null
};

function findChromiumPath() {
    if (process.env.CHROMIUM_PATH && fs.existsSync(process.env.CHROMIUM_PATH)) {
        return process.env.CHROMIUM_PATH;
    }

    const candidates = [
        '/usr/bin/chromium-browser',
        '/usr/bin/chromium',
        '/data/data/com.termux/files/usr/bin/chromium-browser',
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
    ];

    for (const candidate of candidates) {
        if (fs.existsSync(candidate)) {
            return candidate;
        }
    }

    return undefined;
}

function normalizePhone(rawPhone) {
    const digits = String(rawPhone || '').replace(/\D/g, '');
    if (!digits) return '';
    // Convert Egyptian local numbers (01XXXXXXXXX) to international E.164 without '+'
    if (digits.startsWith('01') && digits.length === 11) {
        return `2${digits}`;
    }
    if (digits.startsWith('00')) {
        return digits.slice(2);
    }
    return digits;
}

function initWhatsApp() {
    if (!Client || !LocalAuth) {
        state.status = 'missing_dependency';
        console.log('[WhatsApp] whatsapp-web.js is not installed yet.');
        console.log('[WhatsApp] Install it with: PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true npm install whatsapp-web.js');
        return;
    }

    const botPhone = normalizePhone(process.env.WHATSAPP_BOT_PHONE || '');
    const authDir = path.join(__dirname, '.wwebjs_auth');
    const hasSavedSession = fs.existsSync(path.join(authDir, 'session'));
    const executablePath = findChromiumPath();

    const clientOptions = {
        authStrategy: new LocalAuth({ dataPath: authDir }),
        puppeteer: {
            headless: true,
            executablePath,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
                '--disable-accelerated-2d-canvas',
                '--no-first-run',
                '--no-zygote',
                '--disable-gpu'
            ]
        }
    };

    if (!hasSavedSession && botPhone) {
        clientOptions.pairWithPhoneNumber = {
            phoneNumber: botPhone,
            showNotification: true
        };
        console.log(`[WhatsApp] Requesting pairing code for +${botPhone}...`);
    }

    const client = new Client(clientOptions);
    state.client = client;

    client.on('pairing_code', (code) => {
        state.status = 'waiting_for_pairing';
        state.pairingCode = code;
        console.log('\n==========================================');
        console.log(`WHATSAPP PAIRING CODE: ${code}`);
        console.log('Open WhatsApp -> Linked Devices -> Link a Device -> Link with phone number');
        console.log('Enter this code on your phone.');
        console.log('==========================================\n');
    });

    client.on('qr', (qr) => {
        if (!botPhone) {
            state.status = 'waiting_for_qr';
            console.log('[WhatsApp] QR generated (set WHATSAPP_BOT_PHONE in .env to use phone pairing code):', qr);
        }
    });

    client.on('ready', () => {
        state.status = 'ready';
        state.pairingCode = null;
        console.log('[WhatsApp] Client is ready and connected!');
    });

    client.on('auth_failure', (msg) => {
        state.status = 'error';
        console.error('[WhatsApp] Auth failure:', msg);
    });

    client.on('disconnected', (reason) => {
        state.status = 'disconnected';
        console.log('[WhatsApp] Disconnected:', reason);
    });

    client.initialize().catch((err) => {
        state.status = 'error';
        console.error('[WhatsApp] Failed to start Chromium/WhatsApp:', err.message);
    });
}

async function sendWhatsAppCode(rawPhone, code) {
    const phone = normalizePhone(rawPhone);
    if (!phone) {
        throw new Error('Invalid phone number');
    }

    if (!state.client || state.status !== 'ready') {
        throw new Error('WhatsApp bot is not connected yet. Check server terminal for the pairing code.');
    }

    const chatId = `${phone}@c.us`;
    const message = `Your Memora verification code is: ${code}\nThis code expires in 5 minutes.`;
    await state.client.sendMessage(chatId, message);
    return phone;
}

function getWhatsAppStatus() {
    return {
        status: state.status,
        pairingCode: state.pairingCode
    };
}

module.exports = {
    initWhatsApp,
    sendWhatsAppCode,
    getWhatsAppStatus,
    normalizePhone
};
