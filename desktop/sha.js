// Fingerprint helpers for the desktop updater: the exe is only swapped when the file
// that arrived matches the fingerprint published for that version.
const fs = require('node:fs');
const crypto = require('node:crypto');

function parseSha(text) {
    const match = /\b([a-f0-9]{64})\b/i.exec(String(text || ''));
    return match ? match[1].toLowerCase() : '';
}

function sha256File(file) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = fs.createReadStream(file);
        stream.on('data', (chunk) => hash.update(chunk));
        stream.on('error', reject);
        stream.on('end', () => resolve(hash.digest('hex')));
    });
}

async function verifyFile(file, expected) {
    const want = parseSha(expected);
    if (!want) return { ok: false, reason: 'missing', actual: '' };
    const actual = await sha256File(file);
    return { ok: actual === want, reason: actual === want ? 'match' : 'mismatch', actual };
}

module.exports = { parseSha, sha256File, verifyFile };
