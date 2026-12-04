import https from 'https';
import crypto from 'crypto';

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

function safeComparePassword(inputPwd, actualPwd) {
    if (!inputPwd || !actualPwd) return false;
    const a = Buffer.from(String(inputPwd).trim());
    const b = Buffer.from(String(actualPwd).trim());
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

async function writeSecurityLog(hostname, apiKey, eventType, ip, deviceHash, details) {
    try {
        const payload = JSON.stringify({
            event_type: eventType,
            ip_address: ip || 'unknown',
            device_hash: deviceHash || null,
            details: String(details || '').slice(0, 500)
        });
        await httpsRequest({
            hostname: hostname,
            port: 443,
            path: '/rest/v1/security_logs',
            method: 'POST',
            family: 4,
            headers: {
                'Content-Type': 'application/json',
                'apikey': apiKey,
                'Prefer': 'return=minimal',
                'Content-Length': Buffer.byteLength(payload)
            }
        }, payload);
    } catch (e) {}
}

export default async function handler(req, res) {
    const SUPABASE_URL = process.env.SUPABASE_URL;
    const SUPABASE_KEY = process.env.SUPABASE_KEY;
    const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
    const TG_BOT_TOKEN = process.env.TG_BOT_TOKEN;
    const TG_CHAT_ID = process.env.TG_CHAT_ID;

    if (req.method === 'GET') {
        if (!SUPABASE_URL || !SUPABASE_KEY) return res.status(200).json({ banner_text: '', maintenance_mode: false });
        try {
            const baseOrigin = new URL(SUPABASE_URL.trim()).origin;
            const setRes = await httpsRequest({
                hostname: new URL(baseOrigin).hostname,
                port: 443,
                path: '/rest/v1/portal_settings?id=eq.1&select=banner_text,maintenance_mode,links_json,countdown_title,countdown_target',
                method: 'GET',
                family: 4,
                headers: { 'apikey': SUPABASE_KEY.trim() }
            });
            const row = (Array.isArray(setRes.data) && setRes.data.length > 0) ? setRes.data.shift() : {};
            return res.status(200).json({
                banner_text: row.banner_text || '',
                maintenance_mode: Boolean(row.maintenance_mode),
                links_json: Array.isArray(row.links_json) ? row.links_json : null,
                countdown_title: row.countdown_title || '',
                countdown_target: row.countdown_target || ''
            });
        } catch (e) {
            return res.status(200).json({ banner_text: '', maintenance_mode: false });
        }
    }
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

    const body = req.body || {};
    const { password, action, deviceHash, subnet, noteText, ticketId, text, bannerText, maintenanceMode, linksJson, countdownTitle, countdownTarget } = body;

    if (!SUPABASE_URL || !SUPABASE_KEY || !ADMIN_PASSWORD) {
        return res.status(500).json({ ok: false, error: 'Переменные окружения не настроены на Vercel' });
    }

    const baseOrigin = new URL(SUPABASE_URL.trim()).origin;
    const hostname = new URL(baseOrigin).hostname;
    const apiKey = SUPABASE_KEY.trim();
    const rawIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
    const clientIp = String(rawIp).split(',').shift().trim();

    if (!safeComparePassword(password, ADMIN_PASSWORD)) {
        await writeSecurityLog(hostname, apiKey, 'failed_login', clientIp, null, 'Неверный пароль в админ-панель');
        return res.status(403).json({ ok: false, error: 'Неверный пароль' });
    }

    try {
        if (action === 'stats') {
            const statsRes = await httpsRequest({
                hostname: hostname,
                port: 443,
                path: '/rest/v1/visitors_analytics?select=*&limit=150',
                method: 'GET',
                family: 4,
                headers: { 'apikey': apiKey }
            });
            return res.status(200).json({ ok: true, devices: Array.isArray(statsRes.data) ? statsRes.data : [] });
        }

        if ((action === 'ban' || action === 'shadowban') && deviceHash) {
            const isShadow = action === 'shadowban';
            const banPayload = JSON.stringify({
                device_hash: String(deviceHash).trim(),
                reason: isShadow ? 'Теневой бан' : 'Заблокировано из админ-панели',
                expires_at: null,
                is_shadow: isShadow
            });
            const banRes = await httpsRequest({
                hostname: hostname,
                port: 443,
                path: '/rest/v1/banned_devices?on_conflict=device_hash',
                method: 'POST',
                family: 4,
                headers: {
                    'Content-Type': 'application/json',
                    'apikey': apiKey,
                    'Prefer': 'resolution=merge-duplicates',
                    'Content-Length': Buffer.byteLength(banPayload)
                }
            }, banPayload);
            await writeSecurityLog(hostname, apiKey, action, clientIp, deviceHash, isShadow ? 'Выдан теневой бан' : 'Устройство заблокировано');
            return res.status(200).json({ ok: banRes.status < 300, status: banRes.status, data: banRes.data });
        }

        if (action === 'unban' && deviceHash) {
            const unbanRes = await httpsRequest({
                hostname: hostname,
                port: 443,
                path: `/rest/v1/banned_devices?device_hash=eq.${encodeURIComponent(String(deviceHash).trim())}`,
                method: 'DELETE',
                family: 4,
                headers: { 'apikey': apiKey }
            });
            await writeSecurityLog(hostname, apiKey, 'unban', clientIp, deviceHash, 'Блокировка снята');
            return res.status(200).json({ ok: unbanRes.status < 300 });
        }

        if (action === 'ban_subnet' && subnet) {
            const subPayload = JSON.stringify({
                subnet: String(subnet).trim(),
                reason: 'Блокировка подсети провайдера'
            });
            const subRes = await httpsRequest({
                hostname: hostname,
                port: 443,
                path: '/rest/v1/banned_subnets?on_conflict=subnet',
                method: 'POST',
                family: 4,
                headers: {
                    'Content-Type': 'application/json',
                    'apikey': apiKey,
                    'Prefer': 'resolution=merge-duplicates',
                    'Content-Length': Buffer.byteLength(subPayload)
                }
            }, subPayload);
            await writeSecurityLog(hostname, apiKey, 'ban_subnet', clientIp, deviceHash, 'Заблокирована подсеть ' + subnet);
            return res.status(200).json({ ok: subRes.status < 300, data: subRes.data });
        }

        if (action === 'unban_subnet' && subnet) {
            const unsubRes = await httpsRequest({
                hostname: hostname,
                port: 443,
                path: `/rest/v1/banned_subnets?subnet=eq.${encodeURIComponent(String(subnet).trim())}`,
                method: 'DELETE',
                family: 4,
                headers: { 'apikey': apiKey }
            });
            await writeSecurityLog(hostname, apiKey, 'unban_subnet', clientIp, deviceHash, 'Разблокирована подсеть ' + subnet);
            return res.status(200).json({ ok: unsubRes.status < 300 });
        }

        if (action === 'save_note' && deviceHash) {
            const notePayload = JSON.stringify({
                device_hash: String(deviceHash).trim(),
                note_text: String(noteText || '').trim().slice(0, 300)
            });
            const noteRes = await httpsRequest({
                hostname: hostname,
                port: 443,
                path: '/rest/v1/device_notes?on_conflict=device_hash',
                method: 'POST',
                family: 4,
                headers: {
                    'Content-Type': 'application/json',
                    'apikey': apiKey,
                    'Prefer': 'resolution=merge-duplicates',
                    'Content-Length': Buffer.byteLength(notePayload)
                }
            }, notePayload);
            return res.status(200).json({ ok: noteRes.status < 300 });
        }

        if (action === 'tickets') {
            const tRes = await httpsRequest({
                hostname: hostname,
                port: 443,
                path: '/rest/v1/ticket_messages?select=*&order=created_at.desc&limit=80',
                method: 'GET',
                family: 4,
                headers: { 'apikey': apiKey }
            });
            return res.status(200).json({ ok: true, messages: Array.isArray(tRes.data) ? tRes.data : [] });
        }

        if (action === 'admin_reply' && ticketId && text) {
            const cleanReply = String(text).trim().slice(0, 1000);
            const savePayload = JSON.stringify({
                ticket_id: String(ticketId).trim(),
                sender: 'admin',
                message_text: cleanReply
            });
            await httpsRequest({
                hostname: hostname,
                port: 443,
                path: '/rest/v1/ticket_messages',
                method: 'POST',
                family: 4,
                headers: {
                    'Content-Type': 'application/json',
                    'apikey': apiKey,
                    'Prefer': 'return=minimal',
                    'Content-Length': Buffer.byteLength(savePayload)
                }
            }, savePayload);

            const findRes = await httpsRequest({
                hostname: hostname,
                port: 443,
                path: `/rest/v1/ticket_messages?ticket_id=eq.${encodeURIComponent(String(ticketId).trim())}&thread_id=not.is.null&limit=1`,
                method: 'GET',
                family: 4,
                headers: { 'apikey': apiKey }
            });
            if (Array.isArray(findRes.data) && findRes.data.length > 0 && TG_BOT_TOKEN && TG_CHAT_ID) {
                const tgPayload = JSON.stringify({
                    chat_id: TG_CHAT_ID.trim(),
                    message_thread_id: findRes.data.shift().thread_id,
                    text: `🛡 <b>Ответ из веб-админки:</b>\n${cleanReply}`,
                    parse_mode: 'HTML'
                });
                await httpsRequest({
                    hostname: 'api.telegram.org',
                    port: 443,
                    path: `/bot${TG_BOT_TOKEN.trim()}/sendMessage`,
                    method: 'POST',
                    family: 4,
                    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(tgPayload) }
                }, tgPayload).catch(() => {});
            }
            return res.status(200).json({ ok: true });
        }

        if (action === 'logs') {
            const lRes = await httpsRequest({
                hostname: hostname,
                port: 443,
                path: '/rest/v1/security_logs?select=*&order=created_at.desc&limit=60',
                method: 'GET',
                family: 4,
                headers: { 'apikey': apiKey }
            });
            return res.status(200).json({ ok: true, logs: Array.isArray(lRes.data) ? lRes.data : [] });
        }

        if (action === 'save_settings') {
            const finalCountdownTarget = (countdownTarget && String(countdownTarget).trim() !== '') 
                ? String(countdownTarget).trim() 
                : null;

            const setPayload = JSON.stringify({
                id: 1,
                banner_text: String(bannerText || '').trim().slice(0, 300),
                maintenance_mode: Boolean(maintenanceMode),
                countdown_title: String(countdownTitle || '').trim().slice(0, 100),
                countdown_target: finalCountdownTarget,
                links_json: Array.isArray(linksJson) ? linksJson : null
            });
            const sRes = await httpsRequest({
                hostname: hostname,
                port: 443,
                path: '/rest/v1/portal_settings?on_conflict=id',
                method: 'POST',
                family: 4,
                headers: {
                    'Content-Type': 'application/json',
                    'apikey': apiKey,
                    'Prefer': 'resolution=merge-duplicates',
                    'Content-Length': Buffer.byteLength(setPayload)
                }
            }, setPayload);
            return res.status(200).json({ ok: sRes.status < 300 });
        }

        if (action === 'health') {
            const t0 = Date.now();
            const dbTest = await httpsRequest({
                hostname: hostname,
                port: 443,
                path: '/rest/v1/visitors?select=id&limit=1',
                method: 'GET',
                family: 4,
                headers: { 'apikey': apiKey }
            });
            const latency = Date.now() - t0;
            let botInfo = { ok: false, username: '' };
            let whInfo = { ok: false, pending: 0 };
            if (TG_BOT_TOKEN) {
                const me = await httpsRequest({ hostname: 'api.telegram.org', port: 443, path: `/bot${TG_BOT_TOKEN.trim()}/getMe`, method: 'GET', family: 4 });
                if (me.data && me.data.ok) botInfo = { ok: true, username: '@' + me.data.result.username };
                const wh = await httpsRequest({ hostname: 'api.telegram.org', port: 443, path: `/bot${TG_BOT_TOKEN.trim()}/getWebhookInfo`, method: 'GET', family: 4 });
                if (wh.data && wh.data.ok) whInfo = { ok: Boolean(wh.data.result.url), pending: wh.data.result.pending_update_count || 0 };
            }
            return res.status(200).json({ ok: true, db: { ok: dbTest.status === 200, latencyMs: latency }, bot: botInfo, webhook: whInfo });
        }

        if (action === 'fix_webhook' && TG_BOT_TOKEN) {
            const host = req.headers['x-forwarded-host'] || req.headers.host;
            const whUrl = `https://${host}/api/tg-webhook`;
            
            // Очищаем токен от возможных пробелов
            const cleanToken = TG_BOT_TOKEN.trim();
            
            const whPayload = JSON.stringify({ url: whUrl, allowed_updates: ['message'] });
            
            console.log(`Привязка вебхука к ${whUrl} (токен: ${cleanToken.substring(0, 5)}...)`);
            
            const setWh = await httpsRequest({
                hostname: 'api.telegram.org',
                port: 443,
                path: `/bot${cleanToken}/setWebhook`,
                method: 'POST',
                family: 4,
                headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(whPayload) }
            }, whPayload);
            
            if (!setWh.data || !setWh.data.ok) {
                const errMsg = setWh.data && setWh.data.description ? setWh.data.description : 'Telegram отклонил запрос';
                console.error('Ошибка привязки вебхука:', errMsg);
                return res.status(200).json({ ok: false, error: errMsg });
            }
            
            return res.status(200).json({ ok: true, description: 'Webhook успешно обновлен' });
        }

        if (action === 'cleanup') {
            const rpcPayload = JSON.stringify({ days_keep: 14 });
            const cleanRes = await httpsRequest({
                hostname: hostname,
                port: 443,
                path: '/rest/v1/rpc/cleanup_old_records',
                method: 'POST',
                family: 4,
                headers: {
                    'Content-Type': 'application/json',
                    'apikey': apiKey,
                    'Content-Length': Buffer.byteLength(rpcPayload)
                }
            }, rpcPayload);
            return res.status(200).json({ ok: cleanRes.status < 300, result: cleanRes.data });
        }

        return res.status(400).json({ ok: false, error: 'Неизвестная команда: ' + action });
    } catch (e) {
        return res.status(500).json({ ok: false, error: e.message });
    }
}
