import { httpsRequest, escapeHTML } from './_utils.js';

const rateLimitMap = new Map();
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 2;
const MIN_INTERVAL_MS = 20 * 1000;

function tgRequest(token, method, payload) {
    const postData = JSON.stringify(payload);
    return httpsRequest({
        hostname: 'api.telegram.org', port: 443,
        path: `/bot${token}/${method}`,
        method: 'POST', family: 4,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(postData) }
    }, postData).then(r => r.data);
}

async function checkDeviceBan(supabaseUrl, supabaseKey, deviceHash) {
    if (!supabaseUrl || !supabaseKey || !deviceHash || deviceHash === 'fp_fallback') return null;
    try {
        const baseOrigin = new URL(supabaseUrl.trim()).origin;
        const res = await httpsRequest({
            hostname: new URL(baseOrigin).hostname, port: 443,
            path: `/rest/v1/banned_devices?device_hash=eq.${encodeURIComponent(String(deviceHash).trim())}&select=reason,expires_at,is_shadow`,
            method: 'GET', family: 4, headers: { 'apikey': supabaseKey.trim() }
        });
        if (Array.isArray(res.data) && res.data.length > 0) {
            const first = res.data.shift();
            if (first.expires_at && new Date(first.expires_at) <= new Date()) return null;
            return { reason: first.reason || 'Доступ ограничен', isShadow: Boolean(first.is_shadow) };
        }
    } catch (e) {}
    return null;
}

export default async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).json({ ok: false, description: 'Method not allowed' });
    const clientSig = req.headers['x-portal-client'] || '';
    if (clientSig !== 'pepel-v2-verified') return res.status(403).json({ ok: false, description: 'Доступ запрещен' });

    const rawIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
    const clientIp = String(rawIp).split(',').shift().trim();
    const now = Date.now();
    if (rateLimitMap.size > 1000) rateLimitMap.clear();
    
    const userRecord = rateLimitMap.get(clientIp) || { count: 0, firstRequestTime: now, lastRequestTime: 0 };
    if (now - userRecord.lastRequestTime < MIN_INTERVAL_MS) return res.status(429).json({ ok: false, description: 'Подождите 20 секунд.' });
    if (now - userRecord.firstRequestTime > RATE_LIMIT_WINDOW_MS) { userRecord.count = 1; userRecord.firstRequestTime = now; }
    else { userRecord.count += 1; if (userRecord.count > MAX_REQUESTS_PER_WINDOW) return res.status(429).json({ ok: false, description: 'Лимит 2 в минуту.' }); }
    userRecord.lastRequestTime = now;
    rateLimitMap.set(clientIp, userRecord);

    const TG_BOT_TOKEN = process.env.TG_BOT_TOKEN;
    const TG_CHAT_ID = process.env.TG_CHAT_ID;
    const SUPABASE_URL = process.env.SUPABASE_URL;
    const SUPABASE_KEY = process.env.SUPABASE_KEY;
    if (!TG_BOT_TOKEN || !TG_CHAT_ID) return res.status(500).json({ ok: false, description: 'Ошибка конфигурации' });

    const { text, category, deviceHash, honeypot } = req.body || {};
    if (honeypot) return res.status(200).json({ ok: true });

    const banInfo = await checkDeviceBan(SUPABASE_URL, SUPABASE_KEY, deviceHash);
    if (banInfo) {
        if (banInfo.isShadow) return res.status(200).json({ ok: true, ticketId: String(Math.floor(1000000 + Math.random() * 9000000)) });
        return res.status(403).json({ ok: false, description: `⛔️ ${banInfo.reason}` });
    }

    if (!text || typeof text !== 'string' || text.trim().length < 2) {
        return res.status(400).json({ ok: false, description: 'Слишком короткое сообщение' });
    }
    const cleanText = text.trim();

    try {
        const ticketId = Math.floor(1000000 + Math.random() * 9000000);
        const topicTitle = `#${category === 'admin' ? 'админ' : 'отзыв'}_${ticketId}`;
        const safeText = escapeHTML(cleanText.slice(0, 1000));

        const topicRes = await tgRequest(TG_BOT_TOKEN, 'createForumTopic', { chat_id: TG_CHAT_ID.trim(), name: topicTitle });
        if (!topicRes.ok) return res.status(200).json(topicRes);

        const threadId = topicRes.result.message_thread_id;
        const msgRes = await tgRequest(TG_BOT_TOKEN, 'sendMessage', {
            chat_id: TG_CHAT_ID.trim(),
            message_thread_id: threadId,
            text: `📬 <b>Обращение ${topicTitle}</b>\n\n${safeText}`,
            parse_mode: 'HTML'
        });

        if (msgRes.ok) {
            if (SUPABASE_URL && SUPABASE_KEY) {
                const baseOrigin = new URL(SUPABASE_URL.trim()).origin;
                const initChatPayload = JSON.stringify({
                    ticket_id: String(ticketId),
                    thread_id: Number(threadId),
                    sender: 'user',
                    message_text: cleanText.slice(0, 1000),
                    device_hash: deviceHash || null
                });
                await httpsRequest({
                    hostname: new URL(baseOrigin).hostname, port: 443,
                    path: '/rest/v1/ticket_messages',
                    method: 'POST', family: 4,
                    headers: { 'Content-Type': 'application/json', 'apikey': SUPABASE_KEY.trim(), 'Prefer': 'return=minimal', 'Content-Length': Buffer.byteLength(initChatPayload) }
                }, initChatPayload).catch(e => console.error('DB Error:', e));
            }
            return res.status(200).json({ ok: true, ticketId: String(ticketId) });
        }
        return res.status(200).json(msgRes);
    } catch (error) {
        return res.status(500).json({ ok: false, description: error.message });
    }
}
