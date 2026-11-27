const fs = require('node:fs');
const path = require('node:path');

const DB_PATH = path.join(__dirname, 'memora-db.json');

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
    fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), 'utf8');
}

module.exports = {
    readDb,
    writeDb
};
