/* Memora boot.
 *
 * Loads the interface from the copy inside the APK, or from a newer web bundle that came
 * down as an in-app update. A bundle is only HTML, CSS and app.js, so a change to the
 * interface never needs a new APK. If a bundle does not start, the one before it is put
 * back automatically, and if there is none the APK's own copy runs.
 */
(function () {
    'use strict';

    var BUNDLE_KEY = 'memora_ota_bundle';
    var PREV_KEY = 'memora_ota_prev';
    var PENDING_KEY = 'memora_ota_pending';
    var OK_KEY = 'memora_ota_ok';

    // The server addresses live here now, so a bundle can never lose them.
    try {
        if (!localStorage.memora_api_url) localStorage.memora_api_url = 'http://127.0.0.1:3000';
        if (!localStorage.memora_backup_url) localStorage.memora_backup_url = 'http://100.96.217.181:3000';
        if (localStorage.memora_api_url === 'http://100.96.217.181:3000' && !localStorage.memora_server_order_245) {
            localStorage.memora_api_url = 'http://127.0.0.1:3000';
            localStorage.memora_backup_url = 'http://100.96.217.181:3000';
        }
        localStorage.memora_server_order_245 = '1';
    } catch (e) {}

    var apkVersion = String(window.MEMORA_APP_VERSION || '');

    function readJson(key) {
        try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; }
    }

    function saveJson(key, value) {
        try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
    }

    function drop(key) {
        try { localStorage.removeItem(key); } catch (e) {}
    }

    function usable(bundle) {
        return !!(bundle && bundle.version && bundle.files
            && typeof bundle.files['index.html'] === 'string'
            && typeof bundle.files['app.js'] === 'string');
    }

    function readFlag(key) {
        try { return localStorage.getItem(key) || ''; } catch (e) { return ''; }
    }

    // A bundle that was applied but never reported a clean start is thrown away here, so a
    // bad download can never leave the app stuck on a page that does not run.
    var pending = readFlag(PENDING_KEY);
    var confirmed = readFlag(OK_KEY);
    if (pending && pending !== confirmed) {
        var previous = readJson(PREV_KEY);
        if (usable(previous)) saveJson(BUNDLE_KEY, previous); else drop(BUNDLE_KEY);
        drop(PREV_KEY);
        drop(PENDING_KEY);
    }

    var bundle = readJson(BUNDLE_KEY);
    if (!usable(bundle)) { drop(BUNDLE_KEY); bundle = null; }

    function markBooted() {
        try { localStorage.setItem(OK_KEY, String(window.MEMORA_APP_VERSION || '')); } catch (e) {}
        drop(PENDING_KEY);
    }

    function loadScript(src, onDone) {
        var el = document.createElement('script');
        el.src = src;
        el.onload = function () { if (onDone) onDone(); };
        el.onerror = function () { if (onDone) onDone(); };
        document.body.appendChild(el);
    }

    function runScript(code) {
        var el = document.createElement('script');
        el.text = code + '\n//# sourceURL=memora-bundle-app.js';
        document.body.appendChild(el);
    }

    // Puts the bundle's markup, styles and version into the page that is already open.
    function applyBundle(next) {
        var doc = new DOMParser().parseFromString(String(next.files['index.html'] || ''), 'text/html');
        if (!doc || !doc.body) return false;

        window.MEMORA_APP_VERSION = String(next.version);

        var css = String(next.files['index.css'] || '');
        if (css) {
            var style = document.createElement('style');
            style.id = 'memora-bundle-style';
            style.textContent = css;
            var link = document.querySelector('link[href^="index.css"]');
            if (link && link.parentNode) link.parentNode.replaceChild(style, link);
            else document.head.appendChild(style);
        }

        // Script tags inside innerHTML never run, so they are pulled out and started here.
        var scripts = [];
        Array.prototype.forEach.call(doc.body.querySelectorAll('script'), function (el) {
            var src = el.getAttribute('src') || '';
            if (/boot\.js/i.test(src) || /leaflet\.js/i.test(src)) return;
            scripts.push(src ? { src: src } : { code: el.textContent });
        });
        Array.prototype.forEach.call(doc.body.querySelectorAll('script'), function (el) {
            if (el.parentNode) el.parentNode.removeChild(el);
        });
        if (doc.head) {
            Array.prototype.forEach.call(doc.head.querySelectorAll('script'), function (el) {
                if (el.parentNode) el.parentNode.removeChild(el);
            });
        }

        if (doc.title) document.title = doc.title;
        document.body.innerHTML = doc.body.innerHTML;

        scripts.forEach(function (item) {
            if (item.src) loadScript(item.src); else runScript(item.code);
        });
        return true;
    }

    function startApp() {
        if (bundle) {
            try { localStorage.setItem(PENDING_KEY, String(bundle.version)); } catch (e) {}
            var applied = false;
            try { applied = applyBundle(bundle); } catch (e) { applied = false; }
            if (applied) {
                runScript(String(bundle.files['app.js']));
                // Nothing was confirmed: this bundle does not run, so the one before it
                // comes back and the page starts again on it.
                setTimeout(function () {
                    if (window.__memoraBooted) return;
                    window.MemoraOta.revert();
                    window.location.reload();
                }, 8000);
                return;
            }
            drop(BUNDLE_KEY);
            bundle = null;
            window.MEMORA_APP_VERSION = apkVersion;
        }
        loadScript('app.js?v=' + encodeURIComponent(apkVersion || '1'));
    }

    // The engine app.js uses for an in-app update.
    window.MemoraOta = {
        apkVersion: apkVersion,
        version: function () { return String((bundle && bundle.version) || window.MEMORA_APP_VERSION || apkVersion || ''); },
        hasBundle: function () { return !!bundle; },
        install: function (data) {
            if (!usable(data)) return false;
            var current = readJson(BUNDLE_KEY);
            if (usable(current)) saveJson(PREV_KEY, current);
            var saved = saveJson(BUNDLE_KEY, {
                version: String(data.version),
                files: data.files,
                notes: String(data.notes || ''),
                savedAt: Date.now()
            });
            if (!saved) return false;
            bundle = { version: String(data.version), files: data.files };
            return true;
        },
        revert: function () {
            var previous = readJson(PREV_KEY);
            if (usable(previous)) saveJson(BUNDLE_KEY, previous); else drop(BUNDLE_KEY);
            drop(PREV_KEY);
            drop(PENDING_KEY);
        },
        restart: function () { window.location.reload(); },
        booted: markBooted
    };

    // memora-bridge has to be in place before app.js runs.
    loadScript('memora-bridge.js', startApp);

    window.addEventListener('load', function () {
        setTimeout(function () { if (window.__memoraBooted) markBooted(); }, 3000);
    });
})();
