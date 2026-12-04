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
    
    // Игнорируем сообщения без текста и сообщения от ботов
    if (!msg || !msg.text || (msg.from && msg.from.is_bot)) return res.status(200).json({ ok: true });

    const baseOrigin = new URL(SUPABASE_URL.trim()).origin;
    const hostname = new URL(baseOrigin).hostname;
    const apiKey = SUPABASE_KEY.trim();
    const chatId = msg.chat.id;
    const threadId = msg.message_thread_id;
    const rawText = msg.text.trim();

    // Реагируем только на сообщения из нашей админской группы (и только в ветках)
    if (String(chatId).trim() !== String(TG_CHAT_ID).trim() || !threadId) {
        return res.status(200).json({ ok: true });
    }

    try {
        // Ищем тикет в базе по ID темы (thread_id)
        const findRes = await httpsRequest({
            hostname, port: 443,
            path: `/rest/v1/ticket_messages?thread_id=eq.${threadId}&order=id.asc&limit=1`,
            method: 'GET', family: 4, headers: { 'apikey': apiKey }
        });
        
        // Если тема создана не через сайт, а просто руками в ТГ — пропускаем
        if (!Array.isArray(findRes.data) || findRes.data.length === 0) {
            console.log('Тема не найдена в БД (сообщение из ТГ). Пропускаем.');
            return res.status(200).json({ ok: true });
        }
        
        const ticketInfo = findRes.data[0];

        // Игнорируем команды админа (/ban, /mute и т.д.)
        if (rawText.startsWith('/')) {
            return res.status(200).json({ ok: true });
        }

        // Сохраняем ответ АДМИНА в базу данных
        const payload = JSON.stringify({
            ticket_id: String(ticketInfo.ticket_id), // Принудительно строка
            thread_id: Number(threadId),            // Принудительно число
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

        // Проверяем, сохранилось ли сообщение в базе
        if (dbRes.status >= 300) {
            console.error('❌ ОШИБКА БАЗЫ ДАННЫХ:', dbRes.status, dbRes.data);
        } else {
            console.log('✅ УСПЕХ! Ответ админа сохранен в БД для тикета:', ticketInfo.ticket_id);
        }

    } catch (e) {
        console.error('Критическая ошибка вебхука:', e.message);
    }

    return res.status(200).json({ ok: true });
}
