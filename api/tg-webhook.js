import { httpsRequest, escapeHTML } from './_utils.js';

function tgCall(token, method, payload) {
    const postData = JSON.stringify(payload);
    return httpsRequest({
        hostname: 'api.telegram.org', port: 443,
        path: `/bot${token}/${method}`,
        method: 'POST', family: 4,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(postData) }
    }, postData).then(r => r.data);
}

export default async function handler(req, res) {
    if (req.method !== 'POST') return res.status(200).send('Webhook active');
    
    const TG_BOT_TOKEN = process.env.TG_BOT_TOKEN;
    const TG_CHAT_ID = process.env.TG_CHAT_ID;
    const SUPABASE_URL = process.env.SUPABASE_URL;
    const SUPABASE_KEY = process.env.SUPABASE_KEY;

    const update = req.body || {};
    const msg = update.message || update.edited_message;
    
    if (!msg || !msg.text || (msg.from && msg.from.is_bot)) return res.status(200).json({ ok: true });

    const baseOrigin = new URL(SUPABASE_URL.trim()).origin;
    const hostname = new URL(baseOrigin).hostname;
    const apiKey = SUPABASE_KEY.trim();
    const token = TG_BOT_TOKEN.trim();
    const chatId = msg.chat.id;
    const threadId = msg.message_thread_id;
    const rawText = msg.text.trim();
    const lowerText = rawText.toLowerCase();

    // Игнорируем сообщения из ЛС и без ветки
    if (!threadId) return res.status(200).json({ ok: true });
    if (String(chatId).trim() !== String(TG_CHAT_ID).trim()) return res.status(200).json({ ok: true });

    try {
        const findRes = await httpsRequest({
            hostname, port: 443,
            path: `/rest/v1/ticket_messages?thread_id=eq.${threadId}&order=id.asc&limit=1`,
            method: 'GET', family: 4, headers: { 'apikey': apiKey }
        });
        
        if (!Array.isArray(findRes.data) || findRes.data.length === 0) return res.status(200).json({ ok: true });
        const ticketInfo = findRes.data[0];

        // Команды
        if (lowerText.startsWith('/delete_chat')) {
            await httpsRequest({
                hostname, port: 443,
                path: `/rest/v1/ticket_messages?ticket_id=eq.${encodeURIComponent(ticketInfo.ticket_id)}`,
                method: 'DELETE', family: 4, headers: { 'apikey': apiKey }
            });
            await tgCall(token, 'sendMessage', { chat_id: chatId, message_thread_id: threadId, text: '🗑 История диалога удалена.', parse_mode: 'HTML' });
            await tgCall(token, 'deleteForumTopic', { chat_id: chatId, message_thread_id: threadId });
            return res.status(200).json({ ok: true });
        }

        if (lowerText.startsWith('/ban')) {
            if (!ticketInfo.device_hash || ticketInfo.device_hash === 'fp_fallback') return res.status(200).json({ ok: true });
            const reason = rawText.slice(4).trim() || 'Бан';
            const banPayload = JSON.stringify({ device_hash: ticketInfo.device_hash, reason, expires_at: null });
            await httpsRequest({
                hostname, port: 443, path: '/rest/v1/banned_devices?on_conflict=device_hash', method: 'POST', family: 4,
                headers: { 'Content-Type': 'application/json', 'apikey': apiKey, 'Prefer': 'resolution=merge-duplicates', 'Content-Length': Buffer.byteLength(banPayload) }
            }, banPayload);
            await tgCall(token, 'sendMessage', { chat_id: chatId, message_thread_id: threadId, text: `⛔️ Устройство забанено.`, parse_mode: 'HTML' });
            return res.status(200).json({ ok: true });
        }

        if (rawText.startsWith('/')) return res.status(200).json({ ok: true });

        // Обычный ответ
        const payload = JSON.stringify({
            ticket_id: String(ticketInfo.ticket_id),
            thread_id: Number(threadId),
            sender: 'admin',
            message_text: rawText.slice(0, 1000)
        });
        await httpsRequest({
            hostname, port: 443, path: '/rest/v1/ticket_messages', method: 'POST', family: 4,
            headers: { 'Content-Type': 'application/json', 'apikey': apiKey, 'Prefer': 'return=minimal', 'Content-Length': Buffer.byteLength(payload) }
        }, payload);

    } catch (e) {
        console.error('Webhook error:', e.message);
    }

    return res.status(200).json({ ok: true });
}
