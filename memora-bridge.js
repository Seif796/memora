/* Memora native bridge.
 * Loaded before app.js, only inside the Android app.
 * 1. Points navigator.geolocation at the Capacitor Geolocation plugin, which asks for
 *    the Android runtime permission first (a WebView page cannot do that by itself).
 * 2. Gives the page a window.Notification that posts a real Android notification,
 *    because WebView has no Notification API at all.
 * In a plain browser (no Capacitor) this file returns immediately and changes nothing.
 */
(function () {
    'use strict';

    var Cap = window.Capacitor;
    var isNative = !!(Cap && typeof Cap.isNativePlatform === 'function' && Cap.isNativePlatform());
    if (!isNative) return;

    function getPlugin(name) {
        try {
            if (Cap.Plugins && Cap.Plugins[name]) return Cap.Plugins[name];
            if (typeof Cap.registerPlugin === 'function') return Cap.registerPlugin(name);
        } catch (e) {}
        return null;
    }

    var Geolocation = getPlugin('Geolocation');
    var LocalNotifications = getPlugin('LocalNotifications');

    /* ------------------------------------------------------------------ */
    /* geolocation                                                         */
    /* ------------------------------------------------------------------ */

    function makeError(code, message) {
        return { code: code, message: message, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
    }

    function normalizeError(err, fallbackCode, fallbackMessage) {
        if (err && (err.code === 1 || err.code === 2 || err.code === 3)) return err;
        var text = String((err && (err.message || err.errorMessage)) || '');
        if (/denied|permission|not authorized/i.test(text)) return makeError(1, text || 'Location permission denied');
        if (/timeout|timed out/i.test(text)) return makeError(3, text || 'Location request timed out');
        if (/unavailable|disabled|location services/i.test(text)) return makeError(2, text || 'Location unavailable');
        return makeError(fallbackCode, text || fallbackMessage);
    }

    function nativeOptions(options) {
        var o = options || {};
        var out = {};
        if (typeof o.enableHighAccuracy === 'boolean') out.enableHighAccuracy = o.enableHighAccuracy;
        if (typeof o.timeout === 'number' && o.timeout > 0) out.timeout = o.timeout;
        if (typeof o.maximumAge === 'number' && o.maximumAge >= 0) out.maximumAge = o.maximumAge;
        return out;
    }

    function toPosition(pos) {
        var c = (pos && pos.coords) || {};
        return {
            coords: {
                latitude: Number(c.latitude),
                longitude: Number(c.longitude),
                accuracy: c.accuracy == null ? 0 : Number(c.accuracy),
                altitude: c.altitude == null ? null : Number(c.altitude),
                altitudeAccuracy: c.altitudeAccuracy == null ? null : Number(c.altitudeAccuracy),
                heading: c.heading == null ? null : Number(c.heading),
                speed: c.speed == null ? null : Number(c.speed)
            },
            timestamp: typeof (pos && pos.timestamp) === 'number' ? pos.timestamp : Date.now()
        };
    }

    var permissionPromise = null;

    function ensureLocationPermission() {
        if (!Geolocation) return Promise.reject(makeError(2, 'Geolocation plugin is not available'));
        if (permissionPromise) return permissionPromise;
        permissionPromise = Geolocation.requestPermissions().then(function (res) {
            var state = res && (res.location || res.coarseLocation);
            if (state === 'granted') return true;
            permissionPromise = null; // allow another try after he changes it in Settings
            throw makeError(1, 'Location permission denied');
        }, function (err) {
            permissionPromise = null;
            throw normalizeError(err, 1, 'Location permission denied');
        });
        return permissionPromise;
    }

    if (Geolocation) {
        var watchSeq = 0;
        var watches = {};

        var geoApi = {
            getCurrentPosition: function (success, error, options) {
                ensureLocationPermission().then(function () {
                    return Geolocation.getCurrentPosition(nativeOptions(options));
                }).then(function (pos) {
                    if (typeof success === 'function') success(toPosition(pos));
                }, function (err) {
                    if (typeof error === 'function') error(normalizeError(err, 2, 'Location unavailable'));
                });
            },

            watchPosition: function (success, error, options) {
                var token = ++watchSeq;
                var entry = { realId: null, cleared: false };
                watches[token] = entry;

                ensureLocationPermission().then(function () {
                    return Geolocation.watchPosition(nativeOptions(options), function (pos, err) {
                        if (err) {
                            if (typeof error === 'function') error(normalizeError(err, 2, 'Location unavailable'));
                            return;
                        }
                        if (typeof success === 'function') success(toPosition(pos));
                    });
                }).then(function (id) {
                    entry.realId = id;
                    if (entry.cleared) {
                        Geolocation.clearWatch({ id: id }).catch(function () {});
                    }
                }, function (err) {
                    delete watches[token];
                    if (typeof error === 'function') error(normalizeError(err, 1, 'Location permission denied'));
                });

                return token;
            },

            clearWatch: function (token) {
                var entry = watches[token];
                if (!entry) {
                    // someone handed us a raw plugin id
                    if (Geolocation && token != null) Geolocation.clearWatch({ id: token }).catch(function () {});
                    return;
                }
                entry.cleared = true;
                if (entry.realId != null) Geolocation.clearWatch({ id: entry.realId }).catch(function () {});
                delete watches[token];
            }
        };

        try {
            Object.defineProperty(navigator, 'geolocation', {
                configurable: true,
                enumerable: true,
                get: function () { return geoApi; }
            });
        } catch (e) {
            try { navigator.geolocation = geoApi; } catch (e2) {}
        }
    }

    /* ------------------------------------------------------------------ */
    /* notifications                                                       */
    /* ------------------------------------------------------------------ */

    var notificationPermission = 'default';
    var notificationSeq = 1;

    function refreshNotifUI(attempt) {
        attempt = attempt || 0;
        if (typeof window.updateNotificationUI === 'function') {
            try { window.updateNotificationUI(); } catch (e) {}
            return;
        }
        if (attempt < 12) setTimeout(function () { refreshNotifUI(attempt + 1); }, 300);
    }

    function mapDisplay(display) {
        if (display === 'granted') return 'granted';
        if (display === 'denied') return 'denied';
        return 'default';
    }

    function setNotificationPermission(value) {
        notificationPermission = value;
        try { NativeNotification.permission = value; } catch (e) {}
        refreshNotifUI();
    }

    function NativeNotification(title, options) {
        if (!(this instanceof NativeNotification)) return new NativeNotification(title, options);
        var opts = options || {};
        this.title = String(title == null ? '' : title);
        this.body = String(opts.body == null ? '' : opts.body);
        this.tag = opts.tag ? String(opts.tag) : '';
        this.onclick = null;
        this.onclose = null;
        this.onerror = null;
        this.onshow = null;

        if (!LocalNotifications) return;
        var self = this;
        LocalNotifications.schedule({
            notifications: [{
                id: notificationSeq++,
                title: self.title || 'Memora',
                body: self.body
            }]
        }).then(function () {
            if (typeof self.onshow === 'function') self.onshow();
        }, function (err) {
            if (typeof self.onerror === 'function') self.onerror(err);
            // Never fail silently: the app shows this in its own banner.
            if (typeof window.showBanner === 'function') {
                try {
                    window.showBanner('Notification failed: ' + ((err && (err.message || err.errorMessage)) || 'unknown error'));
                } catch (e) {}
            }
        });
    }

    NativeNotification.permission = 'default';
    NativeNotification.maxActions = 0;

    NativeNotification.requestPermission = function (callback) {
        if (!LocalNotifications) {
            if (typeof callback === 'function') callback('denied');
            return Promise.resolve('denied');
        }
        return LocalNotifications.requestPermissions().then(function (res) {
            var value = mapDisplay(res && res.display);
            setNotificationPermission(value);
            if (typeof callback === 'function') callback(value);
            return value;
        }, function () {
            setNotificationPermission('denied');
            if (typeof callback === 'function') callback('denied');
            return 'denied';
        });
    };

    try {
        Object.defineProperty(window, 'Notification', {
            configurable: true,
            writable: true,
            value: NativeNotification
        });
    } catch (e) {
        try { window.Notification = NativeNotification; } catch (e2) {}
    }

    if (LocalNotifications) {
        LocalNotifications.checkPermissions().then(function (res) {
            var value = mapDisplay(res && res.display);
            if (value !== notificationPermission) setNotificationPermission(value);
        }, function () {});
    }
})();
