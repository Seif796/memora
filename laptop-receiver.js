const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const readline = require('node:readline');
const { execFileSync } = require('node:child_process');

const PHONE_URL_FILE = path.join(__dirname, 'Secert', 'phone-url.txt');

function loadSyncKey() {
    if (process.env.SYNC_KEY) return process.env.SYNC_KEY.trim();
    for (const p of [path.join(__dirname, 'Secert', '.env'), path.join(__dirname, '.env')]) {
        if (!fs.existsSync(p)) continue;
        const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
        for (const line of lines) {
            const m = line.match(/^\s*SYNC_KEY\s*=\s*(.+)$/);
            if (m) return m[1].trim().replace(/^["']|["']$/g, '');
        }
    }
    return '';
}

function getDesktopNewDir() {
    // Everything stays on the flash drive: <USB>\Received
    return path.join(__dirname, 'Received');
}

function ask(question) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise((resolve) => {
        rl.question(question, (ans) => {
            rl.close();
            resolve(ans.trim());
        });
    });
}

async function downloadFromGitHub(destDir) {
    console.log('Downloading latest files to USB Received folder from GitHub...');
    fs.mkdirSync(destDir, { recursive: true });

    const url = `https://github.com/Seif796/memora/archive/refs/heads/main.tar.gz?t=${Date.now()}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('Failed to download from GitHub');

    const tmp = path.join(os.tmpdir(), `memora-gh-${Date.now()}.tar.gz`);
    fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
    execFileSync('tar', ['-xzf', tmp, '--strip-components=1', '-C', destDir]);
    fs.unlinkSync(tmp);

    return fs.readdirSync(destDir).length;
}

async function downloadFromPhone(destDir, phoneUrl, syncKey) {
    console.log(`Downloading files to USB Received folder from Server Mobile (${phoneUrl})...`);
    fs.mkdirSync(destDir, { recursive: true });

    const res = await fetch(`${phoneUrl}/api/receive/archive`, {
        headers: { 'x-sync-key': syncKey }
    });
    if (!res.ok) throw new Error(`Failed to download from Server Mobile (HTTP ${res.status})`);

    const tmp = path.join(os.tmpdir(), `memora-phone-${Date.now()}.tar.gz`);
    fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
    execFileSync('tar', ['-xzf', tmp, '-C', destDir]);
    fs.unlinkSync(tmp);

    return fs.readdirSync(destDir).length;
}

async function main() {
    let destDir = getDesktopNewDir();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    destDir = path.join(destDir, stamp);
    const syncKey = loadSyncKey();

    let savedPhoneUrl = '';
    if (fs.existsSync(PHONE_URL_FILE)) {
        savedPhoneUrl = fs.readFileSync(PHONE_URL_FILE, 'utf8').trim().replace(/\/+$/, '');
    }

    if (!savedPhoneUrl) {
        const entered = await ask('Enter Your Server URL from Termux (or press Enter to skip): ');
        if (entered) {
            savedPhoneUrl = entered.replace(/\/+$/, '');
            fs.mkdirSync(path.dirname(PHONE_URL_FILE), { recursive: true });
            fs.writeFileSync(PHONE_URL_FILE, savedPhoneUrl, 'utf8');
        }
    }

    let botChoice = '';
    if (savedPhoneUrl) {
        try {
            const res = await fetch(`${savedPhoneUrl}/api/receive/source`, {
                headers: { 'x-sync-key': syncKey },
                signal: AbortSignal.timeout(5000)
            });
            if (res.ok) {
                const data = await res.json();
                botChoice = data.source || '';
            }
        } catch {}
    }

    let finalChoice = 'github';
    if (botChoice === 'github' || botChoice === 'phone') {
        const label = botChoice === 'github' ? 'GitHub' : 'Server Mobile';
        console.log(`You selected in Telegram Bot: ${label}`);
        const confirm = await ask(`You chose ${label}, right? Press Enter to confirm (or type 1=GitHub / 2=Server Mobile): `);
        finalChoice = confirm === '1' ? 'github' : confirm === '2' ? 'phone' : botChoice;
    } else {
        console.log('Where do you want to get the files from?');
        console.log('1) GitHub (Seif796/memora)');
        console.log('2) Server Mobile (Termux)');
        const choice = await ask('Choose 1 or 2 (or press Enter for GitHub): ');
        finalChoice = choice === '2' ? 'phone' : 'github';
    }

    if (finalChoice === 'phone' && !savedPhoneUrl) {
        const entered = await ask('Enter Your Server URL from Termux: ');
        savedPhoneUrl = entered.replace(/\/+$/, '');
        if (!savedPhoneUrl) throw new Error('Server Mobile URL is required');
        fs.mkdirSync(path.dirname(PHONE_URL_FILE), { recursive: true });
        fs.writeFileSync(PHONE_URL_FILE, savedPhoneUrl, 'utf8');
    }

    const count = finalChoice === 'phone'
        ? await downloadFromPhone(destDir, savedPhoneUrl, syncKey)
        : await downloadFromGitHub(destDir);

    const sourceLabel = finalChoice === 'phone' ? 'Server Mobile' : 'GitHub';
    console.log(`Tamam! Placed ${count} item(s) on USB in: ${destDir}`);

    if (savedPhoneUrl) {
        await fetch(`${savedPhoneUrl}/api/receive/ack`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-sync-key': syncKey
            },
            body: JSON.stringify({ count, source: sourceLabel, target: 'USB\\Received' })
        }).catch(() => {});
    }
}

main().catch((err) => {
    console.error('Error:', err.message);
    process.exitCode = 1;
});
