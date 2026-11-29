import { httpsRequest, escapeHTML } from './_utils.js';

export default async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

    const TG_BOT_TOKEN = process.env.TG_BOT_TOKEN;
    const TG_CHAT_ID = process.env.TG_CHAT_ID;
    const SUPABASE_URL = process.env.SUPABASE_URL;
    const SUPABASE_KEY = process.env.SUPABASE_KEY;

    const { action, ticketId, text } = req.body || {};

    if (!ticketId) return res.status(400).json({ ok: false, error: 'Не указан номер тикета' });
    if (!SUPABASE_URL || !SUPABASE_KEY) return res.status(500).json({ ok: false, error: 'Ошибка конфигурации' });

    const baseOrigin = new URL(SUPABASE_URL.trim()).origin;
    const hostname = new URL(baseOrigin).hostname;
    const apiKey = SUPABASE_KEY.trim();
    const cleanTicketId = String(ticketId).trim();

    try {
        // 1. Загрузка истории сообщений
        if (action === 'history') {
            const histRes = await httpsRequest({
                hostname, port: 443,
                path: `/rest/v1/ticket_messages?ticket_id=eq.${encodeURIComponent(cleanTicketId)}&order=created_at.asc`,
                method: 'GET', family: 4,
                headers: { 'apikey': apiKey }
            });
            
            if (histRes.status >= 300) {
                console.error('Ошибка чтения из БД:', histRes.data);
            }

            return res.status(200).json({ 
                ok: true, 
                messages: Array.isArray(histRes.data) ? histRes.data : [] 
            });
        }

        // 2. Отправка сообщения от пользователя с сайта
        if (action === 'reply' && text && text.trim().length > 0) {
            const findRes = await httpsRequest({
                hostname, port: 443,
                path: `/rest/v1/ticket_messages?ticket_id=eq.${encodeURIComponent(cleanTicketId)}&select=thread_id&limit=1`,
                method: 'GET', family: 4,
                headers: { 'apikey': apiKey }
            });

            if (!Array.isArray(findRes.data) || findRes.data.length === 0) {
                return res.status(404).json({ ok: false, error: 'Диалог не найден' });
            }

            const threadId = findRes.data[0].thread_id;
            const cleanText = text.trim().slice(0, 1000);

            const dbPayload = JSON.stringify({
                ticket_id: cleanTicketId, 
                thread_id: Number(threadId), // Приводим к числу
                sender: 'user', 
                message_text: cleanText
            });
            
            const saveRes = await httpsRequest({
                hostname, port: 443,
                path: '/rest/v1/ticket_messages',
                method: 'POST', family: 4,
                headers: {
                    'Content-Type': 'application/json', 'apikey': apiKey,
                    'Prefer': 'return=minimal', 'Content-Length': Buffer.byteLength(dbPayload)
                }
            }, dbPayload);

            if (saveRes.status >= 300) {
                console.error('Ошибка записи в БД (юзер):', saveRes.data);
                return res.status(500).json({ ok: false, error: 'Ошибка БД' });
            }

            if (TG_BOT_TOKEN && TG_CHAT_ID && threadId) {
                const tgPayload = JSON.stringify({
                    chat_id: TG_CHAT_ID.trim(),
                    message_thread_id: Number(threadId),
                    text: `💬 <b>Ответ пользователя:</b>\n\n${escapeHTML(cleanText)}`,
                    parse_mode: 'HTML'
                });
                await httpsRequest({
                    hostname: 'api.telegram.org', port: 443,
                    path: `/bot${TG_BOT_TOKEN.trim()}/sendMessage`,
                    method: 'POST', family: 4,
                    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(tgPayload) }
                }, tgPayload).catch(() => {});
            }

            return res.status(200).json({ ok: true });
        }

        return res.status(400).json({ ok: false, error: 'Неверный запрос' });
    } catch (err) {
        console.error('Chat API Error:', err);
        return res.status(500).json({ ok: false, error: err.message });
    }
}
