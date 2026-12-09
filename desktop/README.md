# Memora for Windows

The same page the phone runs, in its own window, with its own updater.

- `npm install` once, then `node prepare-web.js` (copies the shared page from the repo root),
  then `npx electron-builder --win portable` to produce `dist/MemoraDesktop-<version>.exe`.
- The exe checks the phone's server at `/api/update/check` every 15 minutes. When a newer
  release carries a `MemoraDesktop-<version>.exe` asset, it downloads it, swaps the running
  file and restarts itself. Keep the desktop version in step with the app version.
- The first run points at the server URL from the app's Admin settings; the fallback is the
  Tailscale address of the phone.
