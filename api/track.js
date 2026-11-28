import https from 'https';

const keepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 10 });

function httpsRequest(options, payloadStr = null) {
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

function getSubnet(ip) {
    if (!ip || ip === 'unknown') return 'unknown';
    if (ip.includes('.')) return ip.split('.').slice(0, 3).join('.') + '.0/24';
    if (ip.includes(':')) return ip.split(':').slice(0, 4).join(':') + '::/64';
    return ip;
}

function parseDevice(ua) {
    if (!ua) return 'Unknown';
    if (/iPhone/i.test(ua)) return 'iPhone (iOS)';
    if (/iPad/i.test(ua)) return 'iPad (iPadOS)';
    if (/Android/i.test(ua)) return 'Android';
    if (/Windows/i.test(ua)) return 'Windows PC';
    if (/Macintosh|Mac OS/i.test(ua)) return 'Mac (macOS)';
    if (/Linux/i.test(ua)) return 'Linux PC';
    return 'Other';
}

export default async function handler(req, res) {
    if (req.method !== 'POST') {
        return res.status(405).json({ ok: false });
    }

    const SUPABASE_URL = process.env.SUPABASE_URL;
    const SUPABASE_KEY = process.env.SUPABASE_KEY;
    if (!SUPABASE_URL || !SUPABASE_KEY) return res.status(200).json({ ok: false });

    const baseOrigin = new URL(SUPABASE_URL.trim()).origin;
    const hostname = new URL(baseOrigin).hostname;
    const apiKey = SUPABASE_KEY.trim();

    const rawIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
    const ip = String(rawIp).split(',').shift().trim();
    const subnet = getSubnet(ip);
    const country = req.headers['x-vercel-ip-country'] || 'Unknown';
    const city = decodeURIComponent(req.headers['x-vercel-ip-city'] || 'Unknown');
    const ua = req.headers['user-agent'] || '';
    const deviceType = parseDevice(ua);

    const { referer, deviceHash, isBot, webrtcIp, timezone } = req.body || {};
    const cleanHash = deviceHash ? String(deviceHash).trim() : null;
    const cleanWebrtcIp = (webrtcIp && String(webrtcIp).trim() !== ip) ? String(webrtcIp).trim() : null;
    const cleanTz = timezone ? String(timezone).trim().slice(0, 60) : null;

    try {
        // 1. Проверка активного бана или временного мута (игнорируем теневой бан, чтобы не показывать заглушку)
        if (cleanHash && cleanHash !== 'fp_fallback') {
            const banRes = await httpsRequest({
                hostname: hostname,
                port: 443,
                path: `/rest/v1/banned_devices?device_hash=eq.${encodeURIComponent(cleanHash)}&select=reason,expires_at,is_shadow`,
                method: 'GET',
                family: 4,
                headers: { 'apikey': apiKey }
            });

            if (Array.isArray(banRes.data) && banRes.data.length > 0) {
                const banRow = banRes.data.shift();
                if (!banRow.is_shadow && (!banRow.expires_at || new Date(banRow.expires_at) > new Date())) {
                    return res.status(200).json({ ok: true, banned: true, reason: banRow.reason });
                }
            }
        }
                // 1.5. Проверка блокировки подсети провайдера (/24 Subnet Ban)
        if (subnet && subnet !== 'unknown') {
            const subRes = await httpsRequest({
                hostname: hostname,
                port: 443,
                path: `/rest/v1/banned_subnets?subnet=eq.${encodeURIComponent(subnet)}&select=reason`,
                method: 'GET',
                family: 4,
                headers: { 'apikey': apiKey }
            });
            if (Array.isArray(subRes.data) && subRes.data.length > 0) {
                return res.status(200).json({ ok: true, banned: true, reason: subRes.data[0].reason || 'Подсеть заблокирована' });
            }
        }

        // 2. Авто-бан при обнаружении Selenium / Puppeteer
        if (isBot === true && cleanHash && cleanHash !== 'fp_fallback') {
            const botBanPayload = JSON.stringify({
                device_hash: cleanHash,
                reason: 'Авто-бан: эмулятор / бот (Headless)',
                expires_at: null,
                is_shadow: false
            });
            await httpsRequest({
                hostname: hostname,
                port: 443,
                path: '/rest/v1/banned_devices?on_conflict=device_hash',
                method: 'POST',
                family: 4,
                headers: {
                    'Content-Type': 'application/json',
                    'apikey': apiKey,
                    'Prefer': 'resolution=merge-duplicates',
                    'Content-Length': Buffer.byteLength(botBanPayload)
                }
            }, botBanPayload);
            return res.status(200).json({ ok: true, banned: true, reason: 'Обнаружена автоматизация (Бот)' });
        }

        // 3. Запись визита в базу (с фиксацией VPN IP, реального WebRTC IP и часового пояса)
        const insertPayload = JSON.stringify({
            ip_address: ip,
            subnet: subnet,
            country: country,
            city: city,
            device_type: deviceType,
            user_agent: ua.slice(0, 300),
            referer: (referer || 'Direct').slice(0, 300),
            device_hash: cleanHash,
            webrtc_ip: cleanWebrtcIp,
            client_tz: cleanTz
        });

        await httpsRequest({
            hostname: hostname,
            port: 443,
            path: '/rest/v1/visitors',
            method: 'POST',
            family: 4,
            headers: {
                'Content-Type': 'application/json',
                'apikey': apiKey,
                'Prefer': 'return=minimal',
                'Content-Length': Buffer.byteLength(insertPayload)
            }
        }, insertPayload);

        return res.status(200).json({ ok: true, banned: false });
    } catch (e) {
        return res.status(200).json({ ok: false });
    }
}
