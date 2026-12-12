// Invite codes: the owner makes an account in the bot, hands out one code, and the code
// signs that account in once. Shared by the server (login) and the Telegram panel so both
// agree on the file.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const INVITES_FILE = path.join(__dirname, 'Secert', 'invites.json');
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DEFAULT_TTL_HOURS = 24;
// Used and dead codes are kept this long so the bot can still say who used what.
const KEEP_DAYS = 60;

function readEnvFileValue(key) {
    try {
        const file = path.join(__dirname, 'Secert', '.env');
        for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) continue;
            const at = trimmed.indexOf('=');
            if (at === -1) continue;
            if (trimmed.slice(0, at).trim() === key) return trimmed.slice(at + 1).trim();
        }
    } catch {}
    return '';
}

// INVITE_TTL_HOURS in Secert/.env, or 24 hours when it is not set.
function inviteTtlHours() {
    const raw = Number(process.env.INVITE_TTL_HOURS || readEnvFileValue('INVITE_TTL_HOURS'));
    if (Number.isFinite(raw) && raw > 0) return Math.min(raw, 24 * 365);
    return DEFAULT_TTL_HOURS;
}

function readInvites() {
    try {
        const list = JSON.parse(fs.readFileSync(INVITES_FILE, 'utf8'));
        return Array.isArray(list) ? list : [];
    } catch (err) {
        return [];
    }
}

function writeInvites(list) {
    try {
        fs.mkdirSync(path.dirname(INVITES_FILE), { recursive: true });
        fs.writeFileSync(INVITES_FILE, JSON.stringify(list, null, 2), 'utf8');
        return true;
    } catch (err) {
        console.error('[Invite]', err.message);
        return false;
    }
}

function randomBlock(size) {
    let out = '';
    for (let i = 0; i < size; i++) out += ALPHABET[crypto.randomInt(ALPHABET.length)];
    return out;
}

function newInviteCode(list) {
    for (let attempt = 0; attempt < 20; attempt++) {
        const code = `MRA-${randomBlock(4)}-${randomBlock(4)}`;
        if (!list.some((invite) => invite.code === code)) return code;
    }
    throw new Error('Could not generate an invite code');
}

function normalizeInviteCode(code) {
    return String(code || '').trim().toUpperCase();
}

function findInvite(list, code) {
    const wanted = normalizeInviteCode(code);
    if (!wanted) return null;
    return list.find((invite) => invite.code === wanted) || null;
}

function inviteExpired(invite) {
    if (!invite || !invite.expiresAt) return false;
    const at = Date.parse(invite.expiresAt);
    return Number.isFinite(at) && at <= Date.now();
}

// live | used | revoked | expired | missing
function inviteStatus(invite) {
    if (!invite) return 'missing';
    if (invite.usedBy) return 'used';
    if (invite.revokedAt) return 'revoked';
    if (inviteExpired(invite)) return 'expired';
    return 'live';
}

function inviteUsable(invite) {
    return inviteStatus(invite) === 'live';
}

function normalizeRole(role) {
    return String(role || '').trim().toLowerCase() === 'admin' ? 'admin' : 'user';
}

// Old used codes are pruned so the file cannot grow forever.
function pruneInvites(list) {
    const cutoff = Date.now() - KEEP_DAYS * 24 * 3600 * 1000;
    return list.filter((invite) => {
        if (!invite) return false;
        if (inviteStatus(invite) === 'live') return true;
        const at = Date.parse(invite.usedAt || invite.revokedAt || invite.createdAt || '');
        return !Number.isFinite(at) || at >= cutoff;
    });
}

// Returns the new entry, or null when the file could not be written.
function createInvite(options) {
    const opts = options || {};
    const list = pruneInvites(readInvites());
    const hours = Number(opts.ttlHours) > 0 ? Number(opts.ttlHours) : inviteTtlHours();
    const entry = {
        code: newInviteCode(list),
        note: String(opts.note || '').slice(0, 80),
        role: normalizeRole(opts.role),
        username: String(opts.username || '').slice(0, 40),
        email: String(opts.email || '').slice(0, 120),
        userId: opts.userId === undefined || opts.userId === null ? null : opts.userId,
        createdAt: new Date().toISOString(),
        createdBy: String(opts.createdBy || ''),
        expiresAt: new Date(Date.now() + hours * 3600 * 1000).toISOString(),
        usedBy: null,
        usedAt: null,
        usedFrom: '',
        usedDevice: '',
        revokedAt: null
    };
    list.push(entry);
    return writeInvites(list) ? entry : null;
}

// The code is spent the moment it signs someone in. Returns { ok, invite, reason }.
function markInviteUsed(code, info) {
    const list = readInvites();
    const invite = findInvite(list, code);
    const status = inviteStatus(invite);
    if (status !== 'live') return { ok: false, reason: status, invite };
    invite.usedBy = String((info && info.by) || '');
    invite.usedAt = new Date().toISOString();
    invite.usedFrom = String((info && info.ip) || '').slice(0, 80);
    invite.usedDevice = String((info && info.device) || '').slice(0, 120);
    return writeInvites(list) ? { ok: true, invite } : { ok: false, reason: 'write', invite };
}

// Returns { ok, invite, reason }.
function revokeInvite(code) {
    const list = readInvites();
    const invite = findInvite(list, code);
    if (!invite) return { ok: false, reason: 'missing' };
    if (invite.usedBy) return { ok: false, reason: 'used', invite };
    invite.revokedAt = new Date().toISOString();
    return writeInvites(list) ? { ok: true, invite } : { ok: false, reason: 'write', invite };
}

module.exports = {
    INVITES_FILE,
    inviteTtlHours,
    readInvites,
    writeInvites,
    newInviteCode,
    normalizeInviteCode,
    findInvite,
    inviteExpired,
    inviteStatus,
    inviteUsable,
    normalizeRole,
    createInvite,
    markInviteUsed,
    revokeInvite
};
