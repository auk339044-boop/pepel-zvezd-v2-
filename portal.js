var reportedErrorsCount = 0;
function reportClientError(msg, src) {
    if (reportedErrorsCount >= 2) return;
    reportedErrorsCount++;
    fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'client_error', errorMsg: String(msg), errorSource: String(src) })
    }).catch(function(){});
}
window.addEventListener('error', function(e) {
    reportClientError(e.message || 'Script Error', (e.filename || '') + ':' + (e.lineno || 0));
});

function detectAutomationBot() {
    try { return Boolean(navigator.webdriver || !navigator.languages || navigator.languages.length === 0); }
    catch (e) { return false; }
}

async function getAudioFingerprint() {
    try {
        var AudioCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
        if (!AudioCtx) return 'no_audio';
        var context = new AudioCtx(1, 11025, 44100);
        var osc = context.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(10000, context.currentTime);
        var comp = context.createDynamicsCompressor();
        osc.connect(comp);
        comp.connect(context.destination);
        osc.start(0);
        var buffer = await context.startRendering();
        var data = buffer.getChannelData(0);
        var sum = 0;
        for (var i = 1000; i < 1500; i++) sum += Math.abs(data[i]);
        return sum.toFixed(6);
    } catch (e) { return 'audio_err'; }
}

async function getHardwareFingerprint() {
    try {
        var canvas = document.createElement('canvas');
        var ctx = canvas.getContext('2d');
        ctx.font = '14px Arial';
        ctx.fillText('PepelZvezd_Audio_V3', 2, 15);
        var gl = document.createElement('canvas').getContext('webgl');
        var dbg = gl ? gl.getExtension('WEBGL_debug_renderer_info') : null;
        var gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown_gpu';
        var audioSig = await getAudioFingerprint();
        var raw = [canvas.toDataURL(), gpu, audioSig, navigator.hardwareConcurrency || 0, screen.width + 'x' + screen.height].join('|||');
        var hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
        var hex = Array.from(new Uint8Array(hashBuf)).map(function(b) { return b.toString(16).padStart(2, '0'); }).join('');
        return 'fp_' + hex.slice(0, 16);
    } catch (e) { return 'fp_fallback'; }
}

function getRealWebRTCIP() {
    return new Promise(function(resolve) {
        try {
            var RTCPeer = window.RTCPeerConnection || window.webkitRTCPeerConnection || window.mozRTCPeerConnection;
            if (!RTCPeer) return resolve('');
            var pc = new RTCPeer({ iceServers: [{ urls: 'stun:://google.com' }] });
            var foundIp = '';
            pc.createDataChannel('');
            pc.createOffer().then(function(offer) { return pc.setLocalDescription(offer); }).catch(function(){});
            pc.onicecandidate = function(ice) {
                if (!ice || !ice.candidate || !ice.candidate.candidate) return;
                var match = ice.candidate.candidate.match(/([0-9]{1,3}(\.[0-9]{1,3}){3})/);
                if (match && match[1]) {
                    var candidateIp = match[1];
                    if (!/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.|127\.)/.test(candidateIp)) {
                        foundIp = candidateIp;
                    }
                }
            };
            setTimeout(function() {
                try { pc.close(); } catch (e) {}
                resolve(foundIp);
            }, 1200);
        } catch (e) { resolve(''); }
    });
}

function formatMsgTime(isoStr) {
    try { return (isoStr ? new Date(isoStr) : new Date()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return ''; }
}

function formatChatLinks(rawText) {
    var div = document.createElement('div');
    div.textContent = rawText;
    return div.innerHTML.replace(/((https?:\/\/|t\.me\/)[^\s<]+)/gi, function(match) {
        var href = match.toLowerCase().indexOf('t.me/') === 0 ? 'https://' + match : match;
        return '<a href="' + href + '" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" style="color:#38bdf8; text-decoration:underline; word-break:break-all; font-weight:600;">' + match + '</a>';
    });
}

function appendChatBubble(sender, text, timeStr) {
    var box = document.getElementById('chat-messages-list');
    if (!box) return;
    var isAdmin = sender === 'admin';
    var wrapper = document.createElement('div');
    wrapper.style.cssText = 'display:flex; flex-direction:column; max-width:82%; ' + (isAdmin ? 'align-self:flex-start;' : 'align-self:flex-end;');
    var bubble = document.createElement('div');
    bubble.style.cssText = 'padding:10px 14px; line-height:1.45; word-wrap:break-word; ' +
        (isAdmin
            ? 'background:rgba(30,41,59,0.95); border:1px solid rgba(192,132,252,0.35); color:#f8fafc; border-radius:16px 16px 16px 4px;'
            : 'background:linear-gradient(135deg, #6b21a8 0%, #4c1d95 100%); border:1px solid rgba(192,132,252,0.25); color:#ffffff; border-radius:16px 16px 4px 16px;');
    if (isAdmin) {
        var badge = document.createElement('div');
        badge.style.cssText = 'font-size:11px; font-weight:700; color:#c084fc; margin-bottom:4px;';
        badge.innerText = '🛡 Администратор';
        bubble.appendChild(badge);
    }
    var textNode = document.createElement('div');
    textNode.innerHTML = formatChatLinks(text);
    bubble.appendChild(textNode);
    var timeNode = document.createElement('div');
    timeNode.style.cssText = 'font-size:10px; opacity:0.65; text-align:right; margin-top:4px;';
    timeNode.innerText = timeStr || formatMsgTime();
    bubble.appendChild(timeNode);
    wrapper.appendChild(bubble);
    box.appendChild(wrapper);
    box.scrollTop = box.scrollHeight;
}
var fallbackPollTimer = null;
function fetchChatHistory() {
    var tId = localStorage.getItem('active_ticket_id');
    if (!tId) return;
    fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'history', ticketId: tId })
    })
    .then(function(r) { return r.json(); })
    .then(function(data) {
        if (!data.ok || !Array.isArray(data.messages)) return;
        var box = document.getElementById('chat-messages-list');
        if (!box) return;
        box.innerHTML = '';
        data.messages.forEach(function(m) {
            appendChatBubble(m.sender, m.message_text, formatMsgTime(m.created_at));
        });
    }).catch(function(){});
}

function openLiveChat(tId) {
    if (!tId) return;
    localStorage.setItem('active_ticket_id', tId);
    var numEl = document.getElementById('chat-ticket-num');
    var chatBox = document.getElementById('live-chat-box');
    if (numEl) numEl.innerText = tId;
    if (chatBox) chatBox.style.display = 'block';
    fetchChatHistory();
    if (fallbackPollTimer) clearInterval(fallbackPollTimer);
    fallbackPollTimer = setInterval(fetchChatHistory, 3000);
}

function closeLiveChat() {
    localStorage.removeItem('active_ticket_id');
    var chatBox = document.getElementById('live-chat-box');
    if (chatBox) chatBox.style.display = 'none';
    if (fallbackPollTimer) clearInterval(fallbackPollTimer);
}

function sendChatReply() {
    var tId = localStorage.getItem('active_ticket_id');
    var inp = document.getElementById('chat-reply-input');
    if (!inp) return;
    var txt = inp.value.trim();
    if (!tId || !txt) return;
    inp.value = '';
    appendChatBubble('user', txt, formatMsgTime());
    fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reply', ticketId: tId, text: txt })
    }).then(function() { fetchChatHistory(); });
}

var currentAdminPass = '';
var keyBuffer = '';

function openAdminModal() {
    var modal = document.getElementById('admin-modal');
    if (modal) modal.style.display = 'block';
}

document.addEventListener('keydown', function(e) {
    if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
    keyBuffer = (keyBuffer + e.key.toLowerCase()).slice(-4);
    if (keyBuffer === 'root') openAdminModal();
});

var starClicks = 0;
var starEl = document.getElementById('star-trigger');
if (starEl) {
    starEl.addEventListener('click', function() {
        starClicks++;
        if (starClicks >= 5) {
            starClicks = 0;
            openAdminModal();
        }
        setTimeout(function() { starClicks = 0; }, 2500);
    });
}

window.toggleBan = function(hash, act) {
    fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: currentAdminPass, action: act, deviceHash: hash })
    }).then(function() { loadAdminStats(); });
};

function loadAdminStats() {
    var passInput = document.getElementById('admin-pass-input').value;
    if (passInput) currentAdminPass = passInput;
    var errEl = document.getElementById('admin-auth-err');
    errEl.innerText = 'Загрузка...';
    fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: currentAdminPass, action: 'stats' })
    })
    .then(function(r) { return r.json(); })
    .then(function(data) {
        if (!data.ok) { errEl.innerText = data.error || 'Ошибка доступа'; return; }
        errEl.innerText = '';
        document.getElementById('admin-auth-box').style.display = 'none';
        document.getElementById('admin-content-box').style.display = 'block';
        var list = document.getElementById('admin-devices-list');
        list.innerHTML = '';
        (data.devices || []).forEach(function(d) {
            var card = document.createElement('div');
            card.style.cssText = 'background:rgba(30,41,59,0.5); border:1px solid ' + (d.is_banned ? '#ef4444' : 'rgba(255,255,255,0.08)') + '; border-radius:12px; padding:12px; font-size:12px;';
            var btnHtml = d.is_banned
                ? '<button type="button" onclick="toggleBan(\'' + d.device_hash + '\', \'unban\')" style="background:#22c55e;color:#020617;border:none;padding:6px 10px;border-radius:6px;font-weight:700;cursor:pointer;">Разбанить</button>'
                : '<button type="button" onclick="toggleBan(\'' + d.device_hash + '\', \'ban\')" style="background:#ef4444;color:#fff;border:none;padding:6px 10px;border-radius:6px;font-weight:700;cursor:pointer;">⛔️ Бан</button>';

            var realIpsList = (Array.isArray(d.real_ips) && d.real_ips.length > 0) ? d.real_ips.join(', ') : '';
            var locsStr = (d.locations || []).join(', ');
            var tzStr = d.timezone || '';
            var isVpnSuspect = (tzStr.indexOf('Minsk') !== -1 || tzStr.indexOf('Moscow') !== -1) &&
                               (locsStr.indexOf('BY') === -1 && locsStr.indexOf('RU') === -1 && locsStr.indexOf('Unknown') === -1);

            var vpnBadge = (realIpsList || isVpnSuspect)
                ? '<span style="background:rgba(239,68,68,0.2);color:#fca5a5;border:1px solid rgba(239,68,68,0.4);padding:2px 6px;border-radius:6px;font-size:10px;margin-left:6px;">⚠️ VPN / Прокси</span>'
                : '';

            card.innerHTML =
                '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">' +
                    '<div><strong>' + d.device_hash + '</strong>' + vpnBadge + '</div>' +
                    btnHtml +
                '</div>' +
                '<div style="color:#94a3b8;line-height:1.55;">' +
                    '📱 <b>Устройство:</b> ' + (d.device || 'Unknown') + ' | 👁 <b>Визитов:</b> ' + d.total_visits + '<br>' +
                    '🌍 <b>Локация (по IP):</b> ' + locsStr + (tzStr ? ' | 🕒 <b>Время ОС:</b> ' + tzStr : '') + '<br>' +
                    '🌐 <b>Внешний IP (VPN/Сеть):</b> <span style="font-family:monospace;color:#e2e8f0;">' + (d.used_ips || []).join(', ') + '</span>' +
                    (realIpsList ? '<br>🎯 <b>Реальный IP (WebRTC Leak):</b> <span style="font-family:monospace;color:#4ade80;font-weight:700;">' + realIpsList + '</span>' : '') +
                '</div>';
            list.appendChild(card);
        });
    })
    .catch(function(e) { errEl.innerText = 'Ошибка: ' + e.message; });
}

function runSystemHealthCheck() {
    var hBox = document.getElementById('admin-health-box');
    if (!hBox) return;
    hBox.style.display = 'block';
    hBox.innerHTML = '<span style="color:#94a3b8;">⏳ Проверка узлов инфраструктуры...</span>';

    fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: currentAdminPass, action: 'health' })
    })
    .then(function(r) { return r.json(); })
    .then(function(d) {
        if (!d.ok) { hBox.innerHTML = '<span style="color:#ef4444;">Ошибка: ' + (d.error || '') + '</span>'; return; }
        var dbStatus = d.db.ok ? '<span style="color:#4ade80;">🟢 OK (' + d.db.latencyMs + ' мс)</span>' : '<span style="color:#ef4444;">🔴 Ошибка (' + d.db.error + ')</span>';
        var botStatus = d.bot.ok ? '<span style="color:#4ade80;">🟢 Активен (' + d.bot.username + ')</span>' : '<span style="color:#ef4444;">🔴 ' + d.bot.error + '</span>';
        var whStatus = d.webhook.ok ? '<span style="color:#4ade80;">🟢 Подключен (очередь: ' + d.webhook.pending + ')</span>' : '<span style="color:#f59e0b;">🟡 Не задан</span>';

        hBox.innerHTML =
            '<div style="font-weight:700; color:#bae6fd; margin-bottom:6px;">📊 Отчёт о состоянии систем:</div>' +
            '🗄 <b>PostgreSQL (Supabase):</b> ' + dbStatus + '<br>' +
            '🤖 <b>Telegram Bot API:</b> ' + botStatus + '<br>' +
            '🔗 <b>Telegram Webhook:</b> ' + whStatus +
            (d.webhook.lastError ? '<br><span style="color:#f87171;">⚠️ Последняя ошибка ТГ: ' + d.webhook.lastError + '</span>' : '');
    })
    .catch(function() { hBox.innerHTML = '<span style="color:#ef4444;">🔴 Сбой соединения с сервером</span>'; });
}

var closeChatBtn = document.getElementById('close-chat-btn');
if (closeChatBtn) closeChatBtn.addEventListener('click', closeLiveChat);
var sendReplyBtn = document.getElementById('send-reply-btn');
if (sendReplyBtn) sendReplyBtn.addEventListener('click', sendChatReply);
var chatInp = document.getElementById('chat-reply-input');
if (chatInp) chatInp.addEventListener('keydown', function(e) { if (e.key === 'Enter') sendChatReply(); });

var closeAdminBtn = document.getElementById('close-admin-btn');
if (closeAdminBtn) closeAdminBtn.addEventListener('click', function() { document.getElementById('admin-modal').style.display = 'none'; });
var healthBtn = document.getElementById('health-check-btn');
if (healthBtn) healthBtn.addEventListener('click', runSystemHealthCheck);
var loginAdminBtn = document.getElementById('login-admin-btn');
if (loginAdminBtn) loginAdminBtn.addEventListener('click', loadAdminStats);
var refreshAdminBtn = document.getElementById('refresh-admin-btn');
if (refreshAdminBtn) refreshAdminBtn.addEventListener('click', loadAdminStats);

var sendBtn = document.getElementById('send-btn');
if (sendBtn) {
    sendBtn.addEventListener('click', async function() {
        var btn = this;
        var input = document.getElementById('user-msg');
        var cat = document.getElementById('ticket-category').value;
        var status = document.getElementById('status-text');
        var text = input.value.trim();
        status.style.display = 'block';
        if (text.length < 2) { status.style.color = '#ef4444'; status.innerText = 'Минимум 2 символа!'; return; }
        btn.disabled = true;
        status.style.color = '#94a3b8';
        status.innerText = 'Отправка...';
var hwId = await getHardwareFingerprint();
var hpEl = document.getElementById('hp-website');
var hpVal = hpEl ? hpEl.value : '';
fetch('/api/send', {
method: 'POST',
headers: { 'Content-Type': 'application/json', 'X-Portal-Client': 'pepel-v2-verified' },
body: JSON.stringify({ text: text, category: cat, deviceHash: hwId, honeypot: hpVal })
})
.then(function(r) { return r.json(); })
.then(function(d) {
btn.disabled = false;
if (d.ok) {
status.style.color = '#4ade80';
status.innerText = '✨ Сообщение доставлено!';
input.value = '';
if (d.ticketId) openLiveChat(d.ticketId);
} else {
status.style.color = '#ef4444';
status.innerText = 'Ошибка: ' + d.description;
}
})
.catch(function() { btn.disabled = false; status.style.color = '#ef4444'; status.innerText = 'Ошибка сети'; });
});
}
var savedTicket = localStorage.getItem('active_ticket_id');
if (savedTicket) openLiveChat(savedTicket);
setTimeout(async function() {
var hwId = await getHardwareFingerprint();
var realIp = await getRealWebRTCIP();
var tz = '';
try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
fetch('/api/track', {
method: 'POST',
headers: { 'Content-Type': 'application/json' },
body: JSON.stringify({
referer: document.referrer || 'Direct',
deviceHash: hwId,
isBot: detectAutomationBot(),
webrtcIp: realIp,
timezone: tz
})
})
.then(function(r) { return r.json(); })
.then(function(data) {
if (data && data.banned) {
document.body.innerHTML = '⛔️ Доступ ограничен: ' + data.reason + '';
}
}).catch(function(){});
}, 400);
