const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const readline = require('node:readline');
const { execFileSync } = require('node:child_process');

const PHONE_URL_FILE = path.join(__dirname, 'Secert', 'phone-url.txt');

function getDesktopNewDir() {
    const oneDriveDesktop = path.join(os.homedir(), 'OneDrive', 'Desktop');
    const baseDesktop = fs.existsSync(oneDriveDesktop)
        ? oneDriveDesktop
        : path.join(os.homedir(), 'Desktop');
    return path.join(baseDesktop, 'New');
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
    console.log('Downloading latest files from GitHub into Desktop\\New...');
    fs.rmSync(destDir, { recursive: true, force: true });
    fs.mkdirSync(destDir, { recursive: true });

    const url = `https://github.com/Seif796/memora/archive/refs/heads/main.tar.gz?t=${Date.now()}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('Failed to download from GitHub');

    const tmp = path.join(os.tmpdir(), `memora-gh-${Date.now()}.tar.gz`);
    fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
    execFileSync('tar', ['-xzf', tmp, '--strip-components=1', '-C', destDir]);
    fs.unlinkSync(tmp);

    const items = fs.readdirSync(destDir);
    console.log(`Done! Placed ${items.length} item(s) in: ${destDir}`);
}

async function downloadFromPhone(destDir, phoneUrl) {
    console.log(`Downloading files from Phone Server (${phoneUrl}) into Desktop\\New...`);
    fs.rmSync(destDir, { recursive: true, force: true });
    fs.mkdirSync(destDir, { recursive: true });

    const res = await fetch(`${phoneUrl}/api/receive/archive`);
    if (!res.ok) throw new Error('Failed to download from Phone Server');

    const tmp = path.join(os.tmpdir(), `memora-phone-${Date.now()}.tar.gz`);
    fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
    execFileSync('tar', ['-xzf', tmp, '-C', destDir]);
    fs.unlinkSync(tmp);

    const items = fs.readdirSync(destDir);
    console.log(`Done! Placed ${items.length} item(s) in: ${destDir}`);
}

async function main() {
    const destDir = getDesktopNewDir();

    console.log('Where do you want to get the files from?');
    console.log('1) From GitHub (Seif796/memora)');
    console.log('2) From Phone Server (Termux)');
    const choice = await ask('Choose 1 or 2: ');

    if (choice === '2') {
        let phoneUrl = '';
        if (fs.existsSync(PHONE_URL_FILE)) {
            phoneUrl = fs.readFileSync(PHONE_URL_FILE, 'utf8').trim().replace(/\/+$/, '');
        }
        const entered = await ask(
            phoneUrl
                ? `Phone Server URL [${phoneUrl}] (press Enter to use saved): `
                : 'Enter Phone Server URL (e.g. https://xxxx.trycloudflare.com): '
        );
        if (entered) {
            phoneUrl = entered.replace(/\/+$/, '');
            fs.mkdirSync(path.dirname(PHONE_URL_FILE), { recursive: true });
            fs.writeFileSync(PHONE_URL_FILE, phoneUrl, 'utf8');
        }
        if (!phoneUrl) throw new Error('Phone Server URL is required');
        await downloadFromPhone(destDir, phoneUrl);
    } else {
        await downloadFromGitHub(destDir);
    }
}

main().catch((err) => {
    console.error('Error:', err.message);
    process.exitCode = 1;
});
