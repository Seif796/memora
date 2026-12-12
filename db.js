const fs = require('node:fs');
const path = require('node:path');

const SECRET_DIR = path.join(__dirname, 'Secert');
const DB_PATH = path.join(SECRET_DIR, 'memora-db.json');

function emptyDb() {
    return { users: [], otps: [], sessions: [], tasks: [], blockedIps: [], devices: [], blockedDevices: [] };
}

function readDb() {
    if (!fs.existsSync(DB_PATH)) {
        return emptyDb();
    }
    try {
        const parsed = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
        return {
            users: parsed.users || [],
            otps: parsed.otps || [],
            sessions: parsed.sessions || [],
            tasks: parsed.tasks || [],
            // Blocked IPs live here so the list survives a restart.
            blockedIps: Array.isArray(parsed.blockedIps) ? parsed.blockedIps : [],
            // Laptops he let in, and the ones he refused for good.
            devices: Array.isArray(parsed.devices) ? parsed.devices : [],
            blockedDevices: Array.isArray(parsed.blockedDevices) ? parsed.blockedDevices : [],
            // Pairing codes for the laptop's way in when the phone shows nothing.
            pairCodes: Array.isArray(parsed.pairCodes) ? parsed.pairCodes : [],
            pairTries: Array.isArray(parsed.pairTries) ? parsed.pairTries : [],
            // Emails that were banned outright: a ban has to outlive the restart, or the same
            // person signs up again with the same address.
            bannedEmails: Array.isArray(parsed.bannedEmails) ? parsed.bannedEmails : [],
            ownerCredential: parsed.ownerCredential || null
        };
    } catch {
        return emptyDb();
    }
}

function writeDb(data) {
    const out = {
        users: data.users || [],
        otps: data.otps || [],
        sessions: data.sessions || [],
        tasks: data.tasks || [],
        devices: Array.isArray(data.devices) ? data.devices : [],
        blockedDevices: Array.isArray(data.blockedDevices) ? data.blockedDevices : [],
        pairCodes: Array.isArray(data.pairCodes) ? data.pairCodes : [],
        pairTries: Array.isArray(data.pairTries) ? data.pairTries : [],
        bannedEmails: Array.isArray(data.bannedEmails) ? data.bannedEmails : [],
        ownerCredential: data.ownerCredential || null
    };

    // Any caller that does not touch blockedIps must not wipe it.
    if (Array.isArray(data.blockedIps)) {
        out.blockedIps = data.blockedIps;
    } else {
        try {
            const current = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
            out.blockedIps = Array.isArray(current.blockedIps) ? current.blockedIps : [];
        } catch {
            out.blockedIps = [];
        }
    }

    fs.mkdirSync(SECRET_DIR, { recursive: true });
    const tmp = DB_PATH + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(out, null, 2), 'utf8');
    fs.renameSync(tmp, DB_PATH);
}

// A short tag for a session token: enough to name a session in Telegram, never the token
// itself. The server stores the token, the bot shows the tag, and killing one is a lookup.
function sessionTag(token) {
    return require('node:crypto').createHash('sha256').update(String(token || '')).digest('hex').slice(0, 8);
}

module.exports = {
    readDb,
    writeDb,
    sessionTag
};
