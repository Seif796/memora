// Copies the shared page into the desktop shell. Run before every build so the exe always
// carries the same page the phone has.
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const out = path.join(__dirname, 'web');
const files = ['index.html', 'app.js', 'index.css', 'boot.js', 'memora-bridge.js', 'version.json', 'manifest.json', 'logo.png', 'favicon.png', 'favicon-round.png'];
fs.mkdirSync(out, { recursive: true });
for (const file of files) {
    fs.copyFileSync(path.join(root, file), path.join(out, file));
}
if (fs.existsSync(path.join(root, 'vendor'))) {
    fs.cpSync(path.join(root, 'vendor'), path.join(out, 'vendor'), { recursive: true });
}
console.log('web/ refreshed from the repo');
