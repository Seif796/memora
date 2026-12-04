const fs = require('node:fs');
const path = require('node:path');

const SECRET_DIR = path.join(__dirname, 'Secert');
const DB_PATH = path.join(SECRET_DIR, 'memora-db.json');

function readDb() {
    if (!fs.existsSync(DB_PATH)) {
        return { users: [], otps: [], sessions: [], tasks: [] };
    }
    try {
        const parsed = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
        return {
            users: parsed.users || [],
            otps: parsed.otps || [],
            sessions: parsed.sessions || [],
            tasks: parsed.tasks || []
        };
    } catch {
        return { users: [], otps: [], sessions: [], tasks: [] };
    }
}

function writeDb(data) {
    fs.mkdirSync(SECRET_DIR, { recursive: true });
    const tmp = DB_PATH + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, DB_PATH);
}

module.exports = {
    readDb,
    writeDb
};
