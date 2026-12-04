const fs = require('node:fs');
const path = require('node:path');

const state = {
    status: 'not_initialized',
    pairingCode: null,
    sock: null,
    retries: 0
};

function normalizePhone(rawPhone) {
    const digits = String(rawPhone || '').replace(/\D/g, '');
    if (!digits) return '';
    // Convert Egyptian local numbers (01XXXXXXXXX) to E.164 without '+'
    if (digits.startsWith('01') && digits.length === 11) {
        return `2${digits}`;
    }
    if (digits.startsWith('00')) {
        return digits.slice(2);
    }
    return digits;
}

async function initWhatsApp() {
    let baileys;
    let pino;
    try {
        baileys = await import('@whiskeysockets/baileys');
        pino = (await import('pino')).default;
    } catch {
        state.status = 'missing_dependency';
        console.log('[WhatsApp] Run "npm install" first to enable WhatsApp.');
        return;
    }

    const makeWASocket = baileys.default?.default || baileys.default || baileys.makeWASocket;
    const { useMultiFileAuthState, DisconnectReason } = baileys;

    const botPhone = normalizePhone(process.env.WHATSAPP_BOT_PHONE || '');
    const authDir = path.join(__dirname, 'Secert', 'auth_info_baileys');
    fs.mkdirSync(authDir, { recursive: true });

    const { state: authState, saveCreds } = await useMultiFileAuthState(authDir);

    const sock = makeWASocket({
        auth: authState,
        printQRInTerminal: false,
        logger: pino({ level: 'silent' })
    });

    state.sock = sock;
    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect } = update;

        if (connection === 'close') {
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            const shouldReconnect = statusCode !== DisconnectReason.loggedOut && statusCode !== 401 && state.retries < 5;
            state.status = 'disconnected';
            if (shouldReconnect) {
                state.retries += 1;
                setTimeout(() => initWhatsApp(), 3000);
            }
        } else if (connection === 'open') {
            state.status = 'ready';
            state.pairingCode = null;
            state.retries = 0;
            console.log('[WhatsApp] Connected and ready!');
        }
    });

    if (!sock.authState.creds.registered && botPhone) {
        setTimeout(async () => {
            try {
                const code = await sock.requestPairingCode(botPhone);
                state.status = 'waiting_for_pairing';
                state.pairingCode = code;
                console.log('\n==========================================');
                console.log(`WHATSAPP PAIRING CODE: ${code}`);
                console.log('Open WhatsApp -> Linked Devices -> Link a Device -> Link with phone number');
                console.log('==========================================\n');
            } catch (err) {
                state.status = 'error';
                console.error('[WhatsApp] Failed to get pairing code:', err.message);
            }
        }, 2500);
    }
}

async function sendWhatsAppMessage(rawPhone, text) {
    const phone = normalizePhone(rawPhone);
    if (!phone || !state.sock || state.status !== 'ready') {
        return false;
    }
    const jid = `${phone}@s.whatsapp.net`;
    await state.sock.sendMessage(jid, { text });
    return true;
}

function getWhatsAppStatus() {
    return {
        status: state.status,
        pairingCode: state.pairingCode
    };
}

module.exports = {
    initWhatsApp,
    sendWhatsAppMessage,
    getWhatsAppStatus,
    normalizePhone
};
