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

function tgCall(token, method, payload) {
    const postData = JSON.stringify(payload);
    return httpsRequest({
        hostname: 'api.telegram.org',
        port: 443,
        path: `/bot${token}/${method}`,
        method: 'POST',
        family: 4,
        headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(postData)
        }
    }, postData).then(r => r.data);
}

export default async function handler(req, res) {
    if (req.method !== 'POST') {
        return res.status(200).send('Webhook active');
    }

    const TG_BOT_TOKEN = process.env.TG_BOT_TOKEN;
    const TG_CHAT_ID = process.env.TG_CHAT_ID;
    const SUPABASE_URL = process.env.SUPABASE_URL;
    const SUPABASE_KEY = process.env.SUPABASE_KEY;

    const update = req.body || {};
    const msg = update.message;

    if (!msg || !msg.text || !msg.message_thread_id || (msg.from && msg.from.is_bot)) {
        return res.status(200).json({ ok: true });
    }

    if (TG_CHAT_ID && String(msg.chat.id) !== String(TG_CHAT_ID).trim()) {
        return res.status(200).json({ ok: true });
    }

    const baseOrigin = new URL(SUPABASE_URL.trim()).origin;
    const hostname = new URL(baseOrigin).hostname;
    const apiKey = SUPABASE_KEY.trim();
    const token = TG_BOT_TOKEN.trim();
    const chatId = msg.chat.id;
    const threadId = msg.message_thread_id;
    const rawText = msg.text.trim();
    const lowerText = rawText.toLowerCase();

    try {
        // Универсальный запрос всех доступных колонок по ID ветки
        const findRes = await httpsRequest({
            hostname: hostname,
            port: 443,
            path: `/rest/v1/ticket_messages?thread_id=eq.${threadId}&order=id.asc&limit=1`,
            method: 'GET',
            family: 4,
            headers: { 'apikey': apiKey }
        });

        const ticketInfo = (Array.isArray(findRes.data) && findRes.data.length > 0) ? findRes.data.shift() : null;

        // --- КОМАНДА 1: /delete_chat или /delete chat ---
        if (lowerText.startsWith('/delete_chat') || lowerText.startsWith('/delete chat')) {
            if (ticketInfo && ticketInfo.ticket_id) {
                await httpsRequest({
                    hostname: hostname,
                    port: 443,
                    path: `/rest/v1/ticket_messages?ticket_id=eq.${encodeURIComponent(ticketInfo.ticket_id)}`,
                    method: 'DELETE',
                    family: 4,
                    headers: { 'apikey': apiKey }
                });
            }

            await tgCall(token, 'sendMessage', {
                chat_id: chatId,
                message_thread_id: threadId,
                text: '🗑 <b>История диалога удалена из базы данных.</b> Тема закрывается...',
                parse_mode: 'HTML'
            });

            const delRes = await tgCall(token, 'deleteForumTopic', {
                chat_id: chatId,
                message_thread_id: threadId
            });
            if (!delRes.ok) {
                await tgCall(token, 'closeForumTopic', {
                    chat_id: chatId,
                    message_thread_id: threadId
                });
            }

            return res.status(200).json({ ok: true });
        }

        // --- КОМАНДА 2: /ban [причина] ---
        if (lowerText.startsWith('/ban')) {
            if (!ticketInfo || !ticketInfo.device_hash || ticketInfo.device_hash === 'fp_fallback') {
                await tgCall(token, 'sendMessage', {
                    chat_id: chatId,
                    message_thread_id: threadId,
                    text: '⚠️ Не удалось определить Hardware ID автора этого тикета.'
                });
                return res.status(200).json({ ok: true });
            }

            const reason = rawText.slice(4).trim() || 'Заблокирован администратором в тикете';
            const banPayload = JSON.stringify({
                device_hash: ticketInfo.device_hash,
                reason: reason,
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
                    'Content-Length': Buffer.byteLength(banPayload)
                }
            }, banPayload);

            await tgCall(token, 'sendMessage', {
                chat_id: chatId,
                message_thread_id: threadId,
                text: `⛔️ <b>Устройство заблокировано навсегда!</b>\n🖥 <b>ID:</b> <code>${ticketInfo.device_hash}</code>\n📝 <b>Причина:</b> ${reason}`,
                parse_mode: 'HTML'
            });

            await tgCall(token, 'closeForumTopic', { chat_id: chatId, message_thread_id: threadId });
            return res.status(200).json({ ok: true });
        }
        // --- КОМАНДА 3: /mute [минуты] [причина] ---
        if (lowerText.startsWith('/mute')) {
            if (!ticketInfo || !ticketInfo.device_hash || ticketInfo.device_hash === 'fp_fallback') {
                await tgCall(token, 'sendMessage', {
                    chat_id: chatId,
                    message_thread_id: threadId,
                    text: '⚠️ Не удалось определить Hardware ID автора этого тикета.'
                });
                return res.status(200).json({ ok: true });
            }

            const args = rawText.slice(5).trim().split(/\s+/);
            let minutes = 30;
            let reason = 'Временное ограничение доступа (Мут)';

            if (args.length > 0 && /^\d+$/.test(args)) {
                minutes = Math.min(Math.max(parseInt(args.shift(), 10), 1), 43200);
                if (args.length > 0) reason = args.join(' ');
            } else if (args.length > 0 && args !== '') {
                reason = args.join(' ');
            }

            const expiresAt = new Date(Date.now() + minutes * 60 * 1000).toISOString();
            const mutePayload = JSON.stringify({
                device_hash: ticketInfo.device_hash,
                reason: `🔇 Мут на ${minutes} мин.: ${reason}`,
                expires_at: expiresAt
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
                    'Content-Length': Buffer.byteLength(mutePayload)
                }
            }, mutePayload);

            await tgCall(token, 'sendMessage', {
                chat_id: chatId,
                message_thread_id: threadId,
                text: `🔇 <b>Выдан мут на ${minutes} мин.!</b>\n🖥 <b>ID:</b> <code>${ticketInfo.device_hash}</code>\n📝 <b>Причина:</b> ${reason}`,
                parse_mode: 'HTML'
            });

            return res.status(200).json({ ok: true });
        }

        // Игнорируем любые другие неизвестные команды со слэшем
        if (rawText.startsWith('/')) {
            return res.status(200).json({ ok: true });
        }

        // --- ОБЫЧНЫЙ ОТВЕТ АДМИНА В ДИАЛОГ НА САЙТЕ ---
        if (ticketInfo && ticketInfo.ticket_id) {
            const payload = JSON.stringify({
                ticket_id: ticketInfo.ticket_id,
                thread_id: threadId,
                sender: 'admin',
                message_text: rawText.slice(0, 1000)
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
                    'Content-Length': Buffer.byteLength(payload)
                }
            }, payload);
        }
    } catch (e) {
        console.error('Webhook error:', e.message);
    }

    return res.status(200).json({ ok: true });
}
