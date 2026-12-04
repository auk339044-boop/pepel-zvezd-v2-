import { httpsRequest } from './_utils.js';

export default async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
    const { action, ticketId, text } = req.body || {};
    if (!ticketId) return res.status(400).json({ ok: false, error: 'Не указан тикет' });

    const SUPABASE_URL = process.env.SUPABASE_URL;
    const SUPABASE_KEY = process.env.SUPABASE_KEY;
    const TG_BOT_TOKEN = process.env.TG_BOT_TOKEN;
    const TG_CHAT_ID = process.env.TG_CHAT_ID;

    const baseOrigin = new URL(SUPABASE_URL.trim()).origin;
    const hostname = new URL(baseOrigin).hostname;
    const apiKey = SUPABASE_KEY.trim();
    const cleanTicketId = String(ticketId).trim();

    try {
        if (action === 'history') {
            const histRes = await httpsRequest({
                hostname, port: 443,
                path: `/rest/v1/ticket_messages?ticket_id=eq.${encodeURIComponent(cleanTicketId)}&order=created_at.asc`,
                method: 'GET', family: 4, headers: { 'apikey': apiKey }
            });
            return res.status(200).json({ ok: true, messages: Array.isArray(histRes.data) ? histRes.data : [] });
        }
        return res.status(400).json({ ok: false, error: 'Неверный запрос' });
    } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
    }
}
