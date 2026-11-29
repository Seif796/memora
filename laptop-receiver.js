const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const readline = require('node:readline');
const { execFileSync } = require('node:child_process');

const PHONE_URL_FILE = path.join(__dirname, 'Secert', 'phone-url.txt');

async function getPhoneUrl() {
    if (process.argv[2]) {
        const u = process.argv[2].trim().replace(/\/+$/, '');
        fs.mkdirSync(path.dirname(PHONE_URL_FILE), { recursive: true });
        fs.writeFileSync(PHONE_URL_FILE, u, 'utf8');
        return u;
    }

    if (fs.existsSync(PHONE_URL_FILE)) {
        const saved = fs.readFileSync(PHONE_URL_FILE, 'utf8').trim().replace(/\/+$/, '');
        if (saved) return saved;
    }

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = await new Promise((resolve) => {
        rl.question('Enter Phone Server URL (e.g. https://xxxx.trycloudflare.com): ', resolve);
    });
    rl.close();

    const clean = answer.trim().replace(/\/+$/, '');
    fs.mkdirSync(path.dirname(PHONE_URL_FILE), { recursive: true });
    fs.writeFileSync(PHONE_URL_FILE, clean, 'utf8');
    return clean;
}

async function main() {
    const phoneUrl = await getPhoneUrl();
    if (!phoneUrl) {
        console.error('Phone Server URL is required.');
        process.exit(1);
    }

    console.log(`Laptop Receiver connected to: ${phoneUrl}`);
    console.log('Waiting for /recive command from Telegram...');

    setInterval(async () => {
        try {
            const checkRes = await fetch(`${phoneUrl}/api/receive/pending`);
            if (!checkRes.ok) return;
            const { pending } = await checkRes.json();
            if (!pending) return;

            console.log('[Receive] /recive triggered! Clearing old Receive/ and downloading from phone...');
            const rxDir = path.join(__dirname, 'Receive');
            fs.rmSync(rxDir, { recursive: true, force: true });
            fs.mkdirSync(rxDir, { recursive: true });

            const archRes = await fetch(`${phoneUrl}/api/receive/archive`);
            if (!archRes.ok) throw new Error('Failed to download archive from phone');

            const tmp = path.join(os.tmpdir(), `laptop-rx-${Date.now()}.tar.gz`);
            fs.writeFileSync(tmp, Buffer.from(await archRes.arrayBuffer()));
            execFileSync('tar', ['-xzf', tmp, '-C', __dirname]);
            fs.unlinkSync(tmp);

            const items = fs.readdirSync(rxDir);
            console.log(`[Receive] Done! Placed ${items.length} item(s) in Receive/`);

            await fetch(`${phoneUrl}/api/receive/ack`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ count: items.length })
            });
        } catch (err) {
            console.error('[Receive] Waiting/retry:', err.message);
        }
    }, 3000);
}

main();
