import https from 'https';

const keepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 10 });

export function httpsRequest(options, payloadStr = null) {
    return new Promise((resolve, reject) => {
        const req = https.request({ ...options, agent: keepAliveAgent }, (res) => {
            let data = '';
            res.on('data', (chunk) => { data += chunk; });
            res.on('end', () => {
                try {
                    resolve({ status: res.statusCode, data: data ? JSON.parse(data) : {} });
                } catch (e) {
                    resolve({ status: res.statusCode, data: {} });
                }
            });
        });
        req.on('error', (err) => reject(err));
        if (payloadStr) req.write(payloadStr);
        req.end();
    });
}

export function escapeHTML(str) {
    return String(str).replace(/[&<>'"]/g, tag => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
    }[tag]));
}

export function getSubnet(ip) {
    if (!ip || ip === 'unknown') return 'unknown';
    if (ip.includes('.')) return ip.split('.').slice(0, 3).join('.') + '.0/24';
    if (ip.includes(':')) return ip.split(':').slice(0, 4).join(':') + '::/64';
    return ip;
}

export function parseDevice(ua) {
    if (!ua) return 'Unknown';
    if (/iPhone/i.test(ua)) return 'iPhone (iOS)';
    if (/iPad/i.test(ua)) return 'iPad (iPadOS)';
    if (/Android/i.test(ua)) return 'Android';
    if (/Windows/i.test(ua)) return 'Windows PC';
    if (/Macintosh|Mac OS/i.test(ua)) return 'Mac (macOS)';
    if (/Linux/i.test(ua)) return 'Linux PC';
    return 'Other';
}

export function sanitizeUrl(url) {
    if (!url || typeof url !== 'string') return '#';
    const trimmed = url.trim();
    if (/^(https?:\/\/|tg:\/\/)/i.test(trimmed)) return trimmed;
    return '#';
}

// Кэш настроек портала (живет 60 секунд в памяти Vercel)
let settingsCache = { data: null, timestamp: 0 };
export const SETTINGS_TTL = 60 * 1000;

export function getCachedSettings() {
    if (settingsCache.data && Date.now() - settingsCache.timestamp < SETTINGS_TTL) {
        return settingsCache.data;
    }
    return null;
}

export function setCachedSettings(data) {
    settingsCache.data = data;
    settingsCache.timestamp = Date.now();
}

export function clearSettingsCache() {
    settingsCache.data = null;
    settingsCache.timestamp = 0;
}
