import https from 'https';

const errorRateMap = new Map();
const keepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 10 });

function httpsRequest(options, payloadStr = null) {
    return new Promise((resolve, reject) => {
        const req = https.request({ ...options, agent: keepAliveAgent }, (res) => {
            let data = '';
            res.on('data', (chunk) => { data += chunk; });
            res.on('end', () => {
                try {
                    resolve({ status: res.statusCode, raw: data, data: data ? JSON.parse(data) : {} });
                } catch (e) {
                    resolve({ status: res.statusCode, raw: data, data: {} });
                }
            });
        });
        req.on('error', (err) => reject(err));
        if (payloadStr) req.write(payloadStr);
        req.end();
    });
}

function escapeHTML(str) {
    return String(str || '').replace(/[&<>'"]/g, tag => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
    }[tag]));
}

export default async function handler(req, res) {
    res.setHeader('Content-Type', 'application/json');

    const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
    const SUPABASE_URL = process.env.SUPABASE_URL;
    const SUPABASE_KEY = process.env.SUPABASE_KEY;
    const TG_BOT_TOKEN = process.env.TG_BOT_TOKEN;
    const TG_CHAT_ID = process.env.TG_CHAT_ID;
    const OWNER_TG_ID = process.env.OWNER_TG_ID;

    // 1. Публичный GET-запрос для получения статуса баннера и техработ на главной странице
    if (req.method === 'GET') {
        if (!SUPABASE_URL || !SUPABASE_KEY) return res.status(200).json({ banner_text: '', maintenance_mode: false });
        try {
            const baseOrigin = new URL(SUPABASE_URL.trim()).origin;
            const setRes = await httpsRequest({
                hostname: new URL(baseOrigin).hostname,
                port: 443,
                path: '/rest/v1/portal_settings?id=eq.1&select=banner_text,maintenance_mode',
                method: 'GET',
                family: 4,
                headers: { 'apikey': SUPABASE_KEY.trim() }
            });
            const row = (Array.isArray(setRes.data) && setRes.data.length > 0) ? setRes.data.shift() : {};
            return res.status(200).json({
                banner_text: row.banner_text || '',
                maintenance_mode: Boolean(row.maintenance_mode)
            });
        } catch (e) {
            return res.status(200).json({ banner_text: '', maintenance_mode: false });
        }
    }

    if (req.method !== 'POST') {
        return res.status(405).json({ ok: false, error: 'Method not allowed' });
    }

    let body = req.body;
    if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch (e) { body = {}; }
    }
    body = body || {};

    const { password, action, deviceHash, reason, errorMsg, errorSource, ticketId, text, bannerText, maintenanceMode } = body;

    // 2. Перехватчик клиентских ошибок JS -> Telegram
    if (action === 'client_error') {
        const rawIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
        const ip = String(rawIp).split(',').shift().trim();
        const now = Date.now();
        const rec = errorRateMap.get(ip) || { count: 0, start: now };
        if (now - rec.start > 60000) { rec.count = 1; rec.start = now; }
        else { rec.count += 1; }
        errorRateMap.set(ip, rec);

        if (rec.count <= 3 && TG_BOT_TOKEN && OWNER_TG_ID && errorMsg) {
            const ua = req.headers['user-agent'] || 'Unknown';
            const alertText =
                `🐞 <b>Сбой JS на клиенте!</b>\n` +
                `⚠️ <b>Ошибка:</b> <code>${escapeHTML(String(errorMsg).slice(0, 350))}</code>\n` +
                `📍 <b>Источник:</b> <code>${escapeHTML(String(errorSource || 'unknown').slice(0, 150))}</code>\n` +
                `📱 <b>Браузер:</b> ${escapeHTML(ua.slice(0, 120))}\n` +
                `🌐 <b>IP:</b> <code>${ip}</code>`;

            const postData = JSON.stringify({
                chat_id: OWNER_TG_ID.trim(),
                text: alertText,
                parse_mode: 'HTML'
            });

            await httpsRequest({
                hostname: 'api.telegram.org',
                port: 443,
                path: `/bot${TG_BOT_TOKEN.trim()}/sendMessage`,
                method: 'POST',
                family: 4,
                headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(postData) }
            }, postData).catch(() => {});
        }
        return res.status(200).json({ ok: true });
    }

    if (!ADMIN_PASSWORD || !password || String(password).trim() !== String(ADMIN_PASSWORD).trim()) {
        return res.status(401).json({ ok: false, error: 'Неверный пароль администратора' });
    }

    const baseOrigin = new URL(SUPABASE_URL.trim()).origin;
    const hostname = new URL(baseOrigin).hostname;
    const apiKey = SUPABASE_KEY.trim();

    try {
        // 3. Диагностика систем (System Health-Check)
        if (action === 'health') {
            const report = {
                ok: true,
                db: { ok: false, latencyMs: 0, error: '' },
                bot: { ok: false, username: '', error: '' },
                webhook: { ok: false, url: '', pending: 0, lastError: '' }
            };

            const t0 = Date.now();
            const dbRes = await httpsRequest({
                hostname: hostname,
                port: 443,
                path: '/rest/v1/visitors?select=id&limit=1',
                method: 'GET',
                family: 4,
                headers: { 'apikey': apiKey }
            });
            report.db.latencyMs = Date.now() - t0;
            report.db.ok = dbRes.status >= 200 && dbRes.status < 300;
            if (!report.db.ok) report.db.error = 'HTTP ' + dbRes.status;

            if (TG_BOT_TOKEN) {
                const token = TG_BOT_TOKEN.trim();
                const [meRes, whRes] = await Promise.all([
                    httpsRequest({ hostname: 'api.telegram.org', port: 443, path: `/bot${token}/getMe`, method: 'GET', family: 4 }),
                    httpsRequest({ hostname: 'api.telegram.org', port: 443, path: `/bot${token}/getWebhookInfo`, method: 'GET', family: 4 })
                ]);

                if (meRes.data && meRes.data.ok) {
                    report.bot.ok = true;
                    report.bot.username = '@' + meRes.data.result.username;
                } else {
                    report.bot.error = (meRes.data && meRes.data.description) || 'Ошибка токена';
                }

                if (whRes.data && whRes.data.ok) {
                    report.webhook.ok = Boolean(whRes.data.result.url);
                    report.webhook.url = whRes.data.result.url || 'Не установлен';
                    report.webhook.pending = whRes.data.result.pending_update_count || 0;
                    report.webhook.lastError = whRes.data.result.last_error_message || '';
                }
            }
            return res.status(200).json(report);
        }

        // 4. Перепривязка Telegram Webhook в 1 клик
        if (action === 'fix_webhook' && TG_BOT_TOKEN) {
            const host = req.headers.host || 'pepel-zvezd-v2.vercel.app';
            const webhookUrl = `https://${host}/api/tg-webhook`;
            const setRes = await httpsRequest({
                hostname: 'api.telegram.org',
                port: 443,
                path: `/bot${TG_BOT_TOKEN.trim()}/setWebhook?url=${encodeURIComponent(webhookUrl)}&drop_pending_updates=true`,
                method: 'GET',
                family: 4
            });
            return res.status(200).json({ ok: Boolean(setRes.data && setRes.data.ok), description: setRes.data.description || '' });
        }
        // 5. Сохранение настроек портала (Живой баннер и Режим техработ через Upsert)
        if (action === 'save_settings') {
            const payload = JSON.stringify({
                id: 1,
                banner_text: String(bannerText || '').trim().slice(0, 250),
                maintenance_mode: Boolean(maintenanceMode),
                updated_at: new Date().toISOString()
            });
            const saveRes = await httpsRequest({
                hostname: hostname,
                port: 443,
                path: '/rest/v1/portal_settings?on_conflict=id',
                method: 'POST',
                family: 4,
                headers: {
                    'Content-Type': 'application/json',
                    'apikey': apiKey,
                    'Prefer': 'resolution=merge-duplicates,return=minimal',
                    'Content-Length': Buffer.byteLength(payload)
                }
            }, payload);

            if (saveRes.status >= 400) {
                return res.status(200).json({ ok: false, error: 'Supabase ' + saveRes.status + ': ' + saveRes.raw });
            }
            return res.status(200).json({ ok: true });
        }

        // 6. Получение списка всех диалогов для ответа прямо из админки
        if (action === 'tickets') {
            const msgRes = await httpsRequest({
                hostname: hostname,
                port: 443,
                path: '/rest/v1/ticket_messages?order=created_at.desc&limit=100',
                method: 'GET',
                family: 4,
                headers: { 'apikey': apiKey }
            });
            return res.status(200).json({
                ok: true,
                messages: Array.isArray(msgRes.data) ? msgRes.data : []
            });
        }

        // 7. Ответ администратора пользователю прямо из админ-панели сайта
        if (action === 'admin_reply' && ticketId && text) {
            const cleanTicketId = String(ticketId).trim();
            const cleanText = String(text).trim().slice(0, 1000);

            const findRes = await httpsRequest({
                hostname: hostname,
                port: 443,
                path: `/rest/v1/ticket_messages?ticket_id=eq.${encodeURIComponent(cleanTicketId)}&select=thread_id&limit=1`,
                method: 'GET',
                family: 4,
                headers: { 'apikey': apiKey }
            });

            if (!Array.isArray(findRes.data) || findRes.data.length === 0) {
                return res.status(404).json({ ok: false, error: 'Тикет не найден' });
            }

            const threadId = findRes.data.shift().thread_id;

            const dbPayload = JSON.stringify({
                ticket_id: cleanTicketId,
                thread_id: threadId,
                sender: 'admin',
                message_text: cleanText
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
                    'Content-Length': Buffer.byteLength(dbPayload)
                }
            }, dbPayload);

            if (TG_BOT_TOKEN && TG_CHAT_ID) {
                const tgPayload = JSON.stringify({
                    chat_id: TG_CHAT_ID.trim(),
                    message_thread_id: threadId,
                    text: `🛡 <b>Ответ из Web-Админки:</b>\n\n${escapeHTML(cleanText)}`,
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

        // 8. Статистика устройств и кластеров
        if (action === 'stats') {
            const analyticsRes = await httpsRequest({
                hostname: hostname,
                port: 443,
                path: '/rest/v1/visitors_analytics?limit=50',
                method: 'GET',
                family: 4,
                headers: { 'apikey': apiKey }
            });

            return res.status(200).json({
                ok: true,
                devices: Array.isArray(analyticsRes.data) ? analyticsRes.data : []
            });
        }

        // 9. Бан / Разбан устройства
        if (action === 'ban' && deviceHash) {
            const payload = JSON.stringify({
                device_hash: String(deviceHash).trim(),
                reason: reason || 'Заблокирован через панель управления',
                expires_at: null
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
                    'Content-Length': Buffer.byteLength(payload)
                }
            }, payload);
            return res.status(200).json({ ok: true });
        }

        if (action === 'unban' && deviceHash) {
            await httpsRequest({
                hostname: hostname,
                port: 443,
                path: `/rest/v1/banned_devices?device_hash=eq.${encodeURIComponent(String(deviceHash).trim())}`,
                method: 'DELETE',
                family: 4,
                headers: { 'apikey': apiKey }
            });
            return res.status(200).json({ ok: true });
        }

        return res.status(400).json({ ok: false, error: 'Неизвестная команда' });
    } catch (err) {
        return res.status(500).json({ ok: false, error: 'Сбой сервера: ' + err.message });
    }
}
