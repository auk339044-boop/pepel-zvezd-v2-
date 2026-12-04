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

    // ==========================================================
    // ВЕТКА 1: ПОЛЬЗОВАТЕЛЬ ПИШЕТ БОТУ В ЛИЧКУ (Создаем новый тикет)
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

            await tgCall(token, 'sendMessage', {
                chat_id: TG_CHAT_ID.trim(),
                message_thread_id: newThreadId,
                text: `📬 <b>Обращение ${topicTitle} (из Telegram)</b>\n\n${safeText}`,
                parse_mode: 'HTML'
            });

            // Сохраняем в базу Supabase, чтобы ответы не терялись
            const initChatPayload = JSON.stringify({
                ticket_id: String(ticketId),
                thread_id: Number(newThreadId),
                sender: 'user',
                message_text: rawText.slice(0, 1000),
                device_hash: `tg_${msg.from.id}`
            });

            await httpsRequest({
                hostname, port: 443, path: '/rest/v1/ticket_messages', method: 'POST', family: 4,
                headers: { 'Content-Type': 'application/json', 'apikey': apiKey, 'Prefer': 'return=minimal', 'Content-Length': Buffer.byteLength(initChatPayload) }
            }, initChatPayload);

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
        const findRes = await httpsRequest({
            hostname, port: 443,
            path: `/rest/v1/ticket_messages?thread_id=eq.${threadId}&order=id.asc&limit=1`,
            method: 'GET', family: 4, headers: { 'apikey': apiKey }
        });
        
        if (!Array.isArray(findRes.data) || findRes.data.length === 0) return res.status(200).json({ ok: true });
        const ticketInfo = findRes.data[0];

        if (rawText.startsWith('/')) return res.status(200).json({ ok: true });

        // Сохраняем ответ админа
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

        // Отправляем ответ пользователю в ЛС (если тикет из ТГ)
        if (ticketInfo.device_hash && String(ticketInfo.device_hash).startsWith('tg_')) {
            const tgUserId = String(ticketInfo.device_hash).replace('tg_', '');
            await tgCall(token, 'sendMessage', {
                chat_id: tgUserId,
                text: `💬 <b>Ответ администрации:</b>\n\n${escapeHTML(rawText)}`,
                parse_mode: 'HTML'
            }).catch(() => {});
        }
    } catch (e) {
        console.error('Webhook error:', e.message);
    }

    return res.status(200).json({ ok: true });
}
