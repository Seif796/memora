// Runs before the page. Gives it the desktop bridge, which is also what finds the phone:
// the address search and its error reasons happen in the main process, not in the page.
const { ipcRenderer } = require('electron');

window.memoraDesktop = {
    isDesktop: true,
    check: () => ipcRenderer.invoke('memora:check'),
    install: (version) => ipcRenderer.invoke('memora:install', version),
    setServer: (url) => ipcRenderer.invoke('memora:server', url),
    appVersion: () => ipcRenderer.invoke('memora:version'),
    deviceInfo: () => ipcRenderer.invoke('memora:device-info'),
    discover: (saved) => ipcRenderer.invoke('memora:discover', saved),
    probe: (url) => ipcRenderer.invoke('memora:probe', url),
    onUpdateResult: (cb) => {
        ipcRenderer.on('memora:update-result', (event, message) => {
            try { cb(String(message || '')); } catch (err) {}
        });
    }
};
