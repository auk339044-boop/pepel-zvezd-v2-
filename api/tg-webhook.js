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
    const secret = process.env.TG_WEBHOOK_SECRET;
    if (secret) {
        const incomingSecret = req.headers['x-telegram-bot-api-secret-token'];
        if (incomingSecret !== secret) return res.status(403).send('Forbidden');
    }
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

    // ==========================================================
    // ВЕТКА 1: ПОЛЬЗОВАТЕЛЬ ПИШЕТ БОТУ В ЛИЧКУ (Только Telegram, без БД)
    // ==========================================================
    if (chatId > 0) {
        if (rawText.startsWith('/')) {
            await tgCall(token, 'sendMessage', { chat_id: chatId, text: '👋 Привет! Напиши мне свой вопрос или отзыв, и администрация ответит тебе здесь.' });
            return res.status(200).json({ ok: true });
        }

        try {
            const ticketId = Math.floor(1000000 + Math.random() * 9000000);
            const topicTitle = `#${ticketId}`;
            const safeText = escapeHTML(rawText.slice(0, 1000));

            // Создаем тему в группе
            const topicRes = await tgCall(token, 'createForumTopic', { chat_id: TG_CHAT_ID.trim(), name: topicTitle });
            if (!topicRes.ok) return res.status(200).json({ ok: true });

            const newThreadId = topicRes.result.message_thread_id;

            // Отправляем сообщение в тему (без ID пользователя)
            await tgCall(token, 'sendMessage', {
                chat_id: TG_CHAT_ID.trim(),
                message_thread_id: newThreadId,
                text: `📬 <b>Обращение ${topicTitle} (из Telegram)</b>\n\n${safeText}`,
                parse_mode: 'HTML'
            });

            // ВАЖНО: НИКАКИХ ЗАПРОСОВ К SUPABASE ЗДЕСЬ НЕТ!
            // Мы только отвечаем пользователю в ЛС
            await tgCall(token, 'sendMessage', {
                chat_id: chatId,
                text: `✅ <b>Ваше обращение принято!</b>\nНомер вашего тикета: <code>#${ticketId}</code>\nАдминистратор скоро ответит вам здесь.`,
                parse_mode: 'HTML'
            });
            return res.status(200).json({ ok: true });
        } catch (e) {
            console.error('Ошибка ЛС:', e);
            return res.status(200).json({ ok: true });
        }
    }

    // ==========================================================
    // ВЕТКА 2: СООБЩЕНИЕ ИЗ ГРУППЫ (Админ отвечает в тикет)
    // ==========================================================
    if (String(chatId).trim() !== String(TG_CHAT_ID).trim() || !threadId) return res.status(200).json({ ok: true });

    try {
        // Ищем тикет по ID ветки в базе (нужно только для того, чтобы понять, откуда пришел тикет - с сайта или из ТГ)
        const findRes = await httpsRequest({
            hostname, port: 443,
            path: `/rest/v1/ticket_messages?thread_id=eq.${threadId}&order=id.asc&limit=1`,
            method: 'GET', family: 4, headers: { 'apikey': apiKey }
        });
        
        // Если тикета нет в базе — значит он пришел из Telegram (мы их не сохраняем)
        if (!Array.isArray(findRes.data) || findRes.data.length === 0) {
            // Отвечаем только в Telegram, ничего не пишем в БД
            return res.status(200).json({ ok: true });
        }
        
        const ticketInfo = findRes.data[0];

        // Команды (оставляем как есть, они работают только для сайтовых тикетов)
        if (lowerText.startsWith('/delete_chat') || lowerText.startsWith('/delete chat')) {
            await httpsRequest({ hostname, port: 443, path: `/rest/v1/ticket_messages?ticket_id=eq.${encodeURIComponent(ticketInfo.ticket_id)}`, method: 'DELETE', family: 4, headers: { 'apikey': apiKey } });
            await tgCall(token, 'sendMessage', { chat_id: chatId, message_thread_id: threadId, text: '🗑 <b>История диалога удалена.</b>', parse_mode: 'HTML' });
            const delRes = await tgCall(token, 'deleteForumTopic', { chat_id: chatId, message_thread_id: threadId });
            if (!delRes.ok) await tgCall(token, 'closeForumTopic', { chat_id: chatId, message_thread_id: threadId });
            return res.status(200).json({ ok: true });
        }

        if (lowerText.startsWith('/ban')) {
            if (!ticketInfo.device_hash || ticketInfo.device_hash === 'fp_fallback' || String(ticketInfo.device_hash).startsWith('tg_')) {
                await tgCall(token, 'sendMessage', { chat_id: chatId, message_thread_id: threadId, text: '⚠️ Невозможно забанить (нет Hardware ID).' });
                return res.status(200).json({ ok: true });
            }
            const reason = rawText.slice(4).trim() || 'Бан в тикете';
            const banPayload = JSON.stringify({ device_hash: ticketInfo.device_hash, reason, expires_at: null });
            await httpsRequest({ hostname, port: 443, path: '/rest/v1/banned_devices?on_conflict=device_hash', method: 'POST', family: 4, headers: { 'Content-Type': 'application/json', 'apikey': apiKey, 'Prefer': 'resolution=merge-duplicates', 'Content-Length': Buffer.byteLength(banPayload) } }, banPayload);
            await tgCall(token, 'sendMessage', { chat_id: chatId, message_thread_id: threadId, text: `⛔️ <b>Устройство забанено!</b>`, parse_mode: 'HTML' });
            await tgCall(token, 'closeForumTopic', { chat_id: chatId, message_thread_id: threadId });
            return res.status(200).json({ ok: true });
        }

        if (lowerText.startsWith('/mute')) {
            if (!ticketInfo.device_hash || ticketInfo.device_hash === 'fp_fallback' || String(ticketInfo.device_hash).startsWith('tg_')) {
                await tgCall(token, 'sendMessage', { chat_id: chatId, message_thread_id: threadId, text: '⚠️ Невозможно выдать мут (нет Hardware ID).' });
                return res.status(200).json({ ok: true });
            }
            const args = rawText.slice(5).trim().split(/\s+/).filter(Boolean);
            let minutes = 30, reason = 'Мут';
            if (args.length > 0 && /^\d+$/.test(args[0])) { minutes = Math.min(Math.max(parseInt(args.shift(), 10), 1), 43200); if (args.length > 0) reason = args.join(' '); } 
            else if (args.length > 0) { reason = args.join(' '); }
            const expiresAt = new Date(Date.now() + minutes * 60 * 1000).toISOString();
            const mutePayload = JSON.stringify({ device_hash: ticketInfo.device_hash, reason: `🔇 Мут ${minutes}м: ${reason}`, expires_at: expiresAt });
            await httpsRequest({ hostname, port: 443, path: '/rest/v1/banned_devices?on_conflict=device_hash', method: 'POST', family: 4, headers: { 'Content-Type': 'application/json', 'apikey': apiKey, 'Prefer': 'resolution=merge-duplicates', 'Content-Length': Buffer.byteLength(mutePayload) } }, mutePayload);
            await tgCall(token, 'sendMessage', { chat_id: chatId, message_thread_id: threadId, text: `🔇 <b>Выдан мут на ${minutes} мин.</b>`, parse_mode: 'HTML' });
            return res.status(200).json({ ok: true });
        }

        if (rawText.startsWith('/')) return res.status(200).json({ ok: true });

        // --- ОБЫЧНЫЙ ОТВЕТ АДМИНА ---
        // Если тикет НЕ из базы (то есть из Telegram) — мы просто отправляем ответ в ЛС и НЕ пишем в БД!
        // Если из базы (сайт) — отправляем в ЛС и сохраняем в БД.
        
        if (ticketInfo && ticketInfo.ticket_id) {
            // Если тикет пришел с сайта (device_hash не начинается на tg_), сохраняем в БД
            if (!String(ticketInfo.device_hash).startsWith('tg_')) {
                const payload = JSON.stringify({
                    ticket_id: String(ticketInfo.ticket_id),
                    thread_id: Number(threadId),
                    sender: 'admin',
                    message_text: rawText.slice(0, 1000)
                });
                const dbRes = await httpsRequest({
                    hostname, port: 443, path: '/rest/v1/ticket_messages', method: 'POST', family: 4,
                    headers: { 'Content-Type': 'application/json', 'apikey': apiKey, 'Prefer': 'return=minimal', 'Content-Length': Buffer.byteLength(payload) }
                }, payload);
                if (dbRes.status >= 300) console.error('❌ ОШИБКА ЗАПИСИ В БД:', dbRes.data);
            }

            // Отправляем ответ пользователю в ЛС (если тикет из Telegram)
            if (ticketInfo.device_hash && String(ticketInfo.device_hash).startsWith('tg_')) {
                const tgUserId = String(ticketInfo.device_hash).replace('tg_', '');
                await tgCall(token, 'sendMessage', { chat_id: tgUserId, text: `💬 <b>Ответ:</b>\n\n${escapeHTML(rawText)}`, parse_mode: 'HTML' }).catch(() => {});
            }
        }
    } catch (e) {
        console.error('Webhook error:', e.message);
    }

    return res.status(200).json({ ok: true });
}
