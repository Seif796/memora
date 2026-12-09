// Runs before the page. Gives it the desktop bridge and points it at the server once, so a
// fresh install opens on his phone's server instead of a blank address.
const { ipcRenderer } = require('electron');

try {
    if (!localStorage.getItem('memora_api_url')) {
        localStorage.setItem('memora_api_url', 'http://100.96.217.181:3000');
    }
} catch (err) {}

window.memoraDesktop = {
    isDesktop: true,
    check: () => ipcRenderer.invoke('memora:check'),
    install: (version) => ipcRenderer.invoke('memora:install', version),
    setServer: (url) => ipcRenderer.invoke('memora:server', url),
    appVersion: () => ipcRenderer.invoke('memora:version')
};
