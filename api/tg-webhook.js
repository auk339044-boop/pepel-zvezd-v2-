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

    // Проверяем, что пишут в нашу группу и в ветку
    if (String(chatId).trim() !== String(TG_CHAT_ID).trim() || !threadId) {
        return res.status(200).json({ ok: true });
    }

    try {
        // 1. Ищем тикет в базе по thread_id (приводим к строке и числу для надежности)
        const findRes = await httpsRequest({
            hostname, port: 443,
            path: `/rest/v1/ticket_messages?thread_id=eq.${threadId}&order=id.asc&limit=1`,
            method: 'GET', family: 4, headers: { 'apikey': apiKey }
        });
        
        let ticketInfo = null;
        if (Array.isArray(findRes.data) && findRes.data.length > 0) {
            ticketInfo = findRes.data[0];
        } else {
            // Если не нашли, пробуем найти по строковому значению (на случай если база хранит как текст)
            const findStrRes = await httpsRequest({
                hostname, port: 443,
                path: `/rest/v1/ticket_messages?thread_id=eq.${encodeURIComponent(threadId)}&order=id.asc&limit=1`,
                method: 'GET', family: 4, headers: { 'apikey': apiKey }
            });
            if (Array.isArray(findStrRes.data) && findStrRes.data.length > 0) {
                ticketInfo = findStrRes.data[0];
            }
        }

        // Если тикет так и не нашли (это сообщение из чистой Телеграммы, без сайта)
        if (!ticketInfo) {
            console.log('Тикет не найден (сообщение из ТГ). Пропускаем.');
            return res.status(200).json({ ok: true });
        }

        // Игнорируем команды (/ban, /mute и т.д.)
        if (rawText.startsWith('/')) {
            return res.status(200).json({ ok: true });
        }

        // 2. Сохраняем ответ админа в базу
        const payload = JSON.stringify({
            ticket_id: String(ticketInfo.ticket_id),
            thread_id: Number(threadId),
            sender: 'admin',
            message_text: rawText.slice(0, 1000)
        });

        const dbRes = await httpsRequest({
            hostname, port: 443, path: '/rest/v1/ticket_messages', method: 'POST', family: 4,
            headers: { 
                'Content-Type': 'application/json', 
                'apikey': apiKey, 
                'Prefer': 'return=minimal', 
                'Content-Length': Buffer.byteLength(payload) 
            }
        }, payload);

        if (dbRes.status >= 300) {
            console.error('❌ Ошибка записи ответа в БД:', dbRes.status, dbRes.data);
        } else {
            console.log('✅ Ответ админа успешно записан в БД для тикета', ticketInfo.ticket_id);
        }

    } catch (e) {
        console.error('❌ Ошибка в вебхуке:', e.message);
    }

    return res.status(200).json({ ok: true });
}
