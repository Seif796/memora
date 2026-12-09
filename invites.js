// Invite codes: the owner makes one, hands it out, and it works once.
// Shared by the server (sign-up) and the Telegram panel so both agree on the file.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const INVITES_FILE = path.join(__dirname, 'Secert', 'invites.json');
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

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

function inviteUsable(invite) {
    return !!invite && !invite.usedBy && !invite.revokedAt;
}

// Returns the new entry, or null when the file could not be written.
function createInvite(options) {
    const opts = options || {};
    const list = readInvites();
    const entry = {
        code: newInviteCode(list),
        note: String(opts.note || '').slice(0, 80),
        createdAt: new Date().toISOString(),
        createdBy: String(opts.createdBy || ''),
        usedBy: null,
        usedAt: null,
        revokedAt: null
    };
    list.push(entry);
    return writeInvites(list) ? entry : null;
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
    readInvites,
    writeInvites,
    newInviteCode,
    normalizeInviteCode,
    findInvite,
    inviteUsable,
    createInvite,
    revokeInvite
};
