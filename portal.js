var isAdminUnlocked = false;
var currentAdminPass = '';
var cachedDevices = [];
var fallbackPollTimer = null;
var lastKnownMsgId = 0;

if (window.top !== window.self) window.top.location = window.self.location;

document.addEventListener('contextmenu', function(e) {
    if (!isAdminUnlocked && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'INPUT') e.preventDefault();
});

document.addEventListener('keydown', function(e) {
    if (isAdminUnlocked) return;
    var k = (e.key || '').toUpperCase();
    if (e.keyCode === 123 || ((e.ctrlKey || e.metaKey) && e.shiftKey && (k === 'I' || k === 'J' || k === 'C')) || ((e.ctrlKey || e.metaKey) && (k === 'U' || k === 'S'))) {
        e.preventDefault();
    }
}, true);

async function getHardwareFingerprint() {
    try {
        var c = document.createElement('canvas'), ctx = c.getContext('2d');
        ctx.font = '14px Arial'; ctx.fillText('PepelZvezd_V3', 2, 15);
        var gl = document.createElement('canvas').getContext('webgl');
        var dbg = gl ? gl.getExtension('WEBGL_debug_renderer_info') : null;
        var gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'no_gpu';
        var raw = [c.toDataURL(), gpu, navigator.hardwareConcurrency || 0, screen.width + 'x' + screen.height].join('|');
        var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
        var hex = Array.from(new Uint8Array(buf)).map(function(b) { return b.toString(16).padStart(2, '0'); }).join('');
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
            pc.createOffer().then(function(o) { return pc.setLocalDescription(o); }).catch(function(){});
            pc.onicecandidate = function(ice) {
                if (!ice || !ice.candidate || !ice.candidate.candidate) return;
                var m = ice.candidate.candidate.match(/([0-9]{1,3}(\.[0-9]{1,3}){3})/);
                if (m && m && !/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.|127\.)/.test(m)) foundIp = m;
            };
            setTimeout(function() { try { pc.close(); } catch (e) {} resolve(foundIp); }, 1200);
        } catch (e) { resolve(''); }
    });
}

function formatMsgTime(iso) {
    try { return (iso ? new Date(iso) : new Date()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; }
}

function appendChatBubble(sender, text, timeStr) {
    var box = document.getElementById('chat-messages-list');
    if (!box) return;
    var isAdm = sender === 'admin';
    var w = document.createElement('div');
    w.style.cssText = 'display:flex;flex-direction:column;max-width:82%;' + (isAdm ? 'align-self:flex-start;' : 'align-self:flex-end;');
    var b = document.createElement('div');
    b.style.cssText = 'padding:10px 14px;line-height:1.45;word-wrap:break-word;' + (isAdm ? 'background:rgba(30,41,59,0.95);border:1px solid rgba(192,132,252,0.35);color:#f8fafc;border-radius:16px 16px 16px 4px;' : 'background:linear-gradient(135deg,#6b21a8,#4c1d95);color:#fff;border-radius:16px 16px 4px 16px;');
    if (isAdm) b.innerHTML = '<div style="font-size:11px;font-weight:700;color:#c084fc;margin-bottom:4px;">🛡 Администратор</div>';
    var t = document.createElement('div'); t.textContent = text; b.appendChild(t);
    var tm = document.createElement('div'); tm.style.cssText = 'font-size:10px;opacity:0.65;text-align:right;margin-top:4px;'; tm.innerText = timeStr || formatMsgTime(); b.appendChild(tm);
    w.appendChild(b); box.appendChild(w); box.scrollTop = box.scrollHeight;
}

function fetchChatHistory() {
    var tId = localStorage.getItem('active_ticket_id');
    if (!tId) return;
    fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'history', ticketId: tId }) })
    .then(function(r) { return r.json(); })
    .then(function(d) {
        if (!d.ok || !Array.isArray(d.messages)) return;
        var box = document.getElementById('chat-messages-list');
        if (!box) return;
        box.innerHTML = '';
        d.messages.forEach(function(m) { appendChatBubble(m.sender, m.message_text, formatMsgTime(m.created_at)); });
    }).catch(function(){});
}

function openLiveChat(tId) {
    if (!tId) return;
    localStorage.setItem('active_ticket_id', tId);
    var n = document.getElementById('chat-ticket-num'), c = document.getElementById('live-chat-box');
    if (n) n.innerText = tId; if (c) c.style.display = 'block';
    fetchChatHistory();
    if (fallbackPollTimer) clearInterval(fallbackPollTimer);
    fallbackPollTimer = setInterval(fetchChatHistory, 3000);
}

function renderDevicesList(qStr) {
    var list = document.getElementById('admin-devices-list'), kpi = document.getElementById('adm-kpi-row');
    if (!list) return;
    list.innerHTML = '';
    var q = (qStr || '').toLowerCase().trim(), vpnCnt = 0, banCnt = 0;

    cachedDevices.forEach(function(d) {
        if (d.is_banned || d.is_shadowbanned || d.is_subnet_banned) banCnt++;
        var hasReal = Array.isArray(d.real_ips) && d.real_ips.length > 0;
        var locs = (d.locations || []).join(', '), tz = d.timezone || '';
        if (hasReal || ((tz.indexOf('Minsk') !== -1 || tz.indexOf('Moscow') !== -1) && locs.indexOf('BY') === -1 && locs.indexOf('RU') === -1 && locs.indexOf('Unknown') === -1)) vpnCnt++;
    });

    if (kpi) {
        kpi.innerHTML =
            '<div style="background:rgba(30,41,59,0.6);padding:8px;border-radius:10px;text-align:center;"><div style="font-size:15px;font-weight:700;color:#e9d5ff;">' + cachedDevices.length + '</div><div style="font-size:10px;color:#94a3b8;">Устройств</div></div>' +
            '<div style="background:rgba(30,41,59,0.6);padding:8px;border-radius:10px;text-align:center;"><div style="font-size:15px;font-weight:700;color:#fca5a5;">' + vpnCnt + '</div><div style="font-size:10px;color:#94a3b8;">Под VPN</div></div>' +
            '<div style="background:rgba(30,41,59,0.6);padding:8px;border-radius:10px;text-align:center;"><div style="font-size:15px;font-weight:700;color:#f87171;">' + banCnt + '</div><div style="font-size:10px;color:#94a3b8;">В бане/тени</div></div>';
    }

    cachedDevices.forEach(function(d) {
        var raw = [d.device_hash, d.device, d.admin_note, (d.used_ips || []).join(' '), (d.real_ips || []).join(' '), (d.locations || []).join(' ')].join(' ').toLowerCase();
        if (q && raw.indexOf(q) === -1) return;

        var card = document.createElement('div');
        var bCol = d.is_banned ? '#ef4444' : (d.is_shadowbanned ? '#a855f7' : (d.is_subnet_banned ? '#eab308' : 'rgba(255,255,255,0.08)'));
        card.style.cssText = 'background:rgba(30,41,59,0.5);border:1px solid ' + bCol + ';border-radius:12px;padding:12px;font-size:12px;';

        var sub = (Array.isArray(d.subnets) && d.subnets.length > 0) ? String(d.subnets) : '';
        var btns = '<div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end;">' +
            '<button type="button" class="dev-act-btn" data-act="note" data-hash="' + d.device_hash + '" style="background:rgba(56,189,248,0.15);color:#bae6fd;border:1px solid rgba(56,189,248,0.3);padding:5px 7px;border-radius:6px;font-size:11px;cursor:pointer;">📝</button>';
        if (sub) {
            btns += d.is_subnet_banned
                ? '<button type="button" class="dev-act-btn" data-act="unban_subnet" data-hash="' + d.device_hash + '" data-sub="' + sub + '" style="background:#eab308;color:#020617;border:none;padding:5px 7px;border-radius:6px;font-weight:700;font-size:11px;cursor:pointer;">🌐 Снять /24</button>'
                : '<button type="button" class="dev-act-btn" data-act="ban_subnet" data-hash="' + d.device_hash + '" data-sub="' + sub + '" style="background:rgba(234,179,8,0.2);color:#fde047;border:1px solid #eab308;padding:5px 7px;border-radius:6px;font-size:11px;cursor:pointer;">🌐 /24</button>';
        }
        if (d.is_banned || d.is_shadowbanned) {
            btns += '<button type="button" class="dev-act-btn" data-act="unban" data-hash="' + d.device_hash + '" style="background:#22c55e;color:#020617;border:none;padding:5px 8px;border-radius:6px;font-weight:700;font-size:11px;cursor:pointer;">Снять</button>';
        } else {
            btns += '<button type="button" class="dev-act-btn" data-act="shadowban" data-hash="' + d.device_hash + '" style="background:rgba(168,85,247,0.25);color:#e9d5ff;border:1px solid #c084fc;padding:5px 7px;border-radius:6px;font-size:11px;cursor:pointer;">👻 Тень</button>' +
                    '<button type="button" class="dev-act-btn" data-act="ban" data-hash="' + d.device_hash + '" style="background:#ef4444;color:#fff;border:none;padding:5px 8px;border-radius:6px;font-weight:700;font-size:11px;cursor:pointer;">⛔️ Бан</button>';
        }
        btns += '</div>';

        var rIps = (Array.isArray(d.real_ips) && d.real_ips.length > 0) ? d.real_ips.join(', ') : '';
        var locs = (d.locations || []).join(', '), tz = d.timezone || '';
        var isVpn = rIps || ((tz.indexOf('Minsk') !== -1 || tz.indexOf('Moscow') !== -1) && locs.indexOf('BY') === -1 && locs.indexOf('RU') === -1 && locs.indexOf('Unknown') === -1);
        var badge = (isVpn ? '<span style="background:rgba(239,68,68,0.2);color:#fca5a5;padding:2px 6px;border-radius:6px;font-size:10px;margin-left:5px;">⚠️ VPN</span>' : '') +
                    (d.is_shadowbanned ? '<span style="background:rgba(168,85,247,0.25);color:#e9d5ff;padding:2px 6px;border-radius:6px;font-size:10px;margin-left:5px;">👻 Тень</span>' : '');

card.innerHTML = '' + d.device_hash + '' + badge + '' + btns + '' +
(d.admin_note ? '📌 Заметка: ' + d.admin_note + '' : '') +
'📱 Устройство: ' + (d.device || 'Unknown') + ' | 👁 Визитов: ' + d.total_visits + '
🌍 Локация: ' + locs + (tz ? ' | 🕒 ' + tz : '') + '
🌐 Внешний IP: ' + (d.used_ips || []).join(', ') + '' + (rIps ? '
🎯 Реальный IP: ' + rIps + '' : '') + '';
list.appendChild(card);
});
}
window.loadAdminStats = function() {
var pInp = document.getElementById('admin-pass-input');
if (pInp && pInp.value) currentAdminPass = pInp.value;
var err = document.getElementById('admin-auth-err');
if (err) err.innerText = 'Загрузка...';
fetch('/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: currentAdminPass, action: 'stats' }) })
.then(function(r) { return r.json(); })
.then(function(data) {
if (!data.ok) { if (err) err.innerText = data.error || 'Ошибка доступа'; return; }
isAdminUnlocked = true;
if (err) err.innerText = '';
document.getElementById('admin-auth-box').style.display = 'none';
document.getElementById('admin-content-box').style.display = 'block';
cachedDevices = data.devices || [];
var sInp = document.getElementById('adm-search-input');
renderDevicesList(sInp ? sInp.value : '');
}).catch(function(e) { if (err) err.innerText = 'Ошибка: ' + e.message; });
};
window.sendAdminTicketReply = function(tId, quickText) {
var inp = document.getElementById('adm-reply-' + tId);
var txt = quickText || (inp ? inp.value.trim() : '');
if (!txt) return;
if (inp && !quickText) inp.value = '';
fetch('/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: currentAdminPass, action: 'admin_reply', ticketId: tId, text: txt }) })
.then(function() { loadAdminTickets(); });
};
function loadAdminTickets() {
var box = document.getElementById('adm-tickets-list');
if (!box) return;
box.innerHTML = 'Загрузка диалогов...';
fetch('/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: currentAdminPass, action: 'tickets' }) })
.then(function(r) { return r.json(); })
.then(function(data) {
box.innerHTML = '';
if (!data.ok || !Array.isArray(data.messages) || data.messages.length === 0) { box.innerHTML = 'Диалогов пока нет'; return; }
if (data.messages && data.messages.id > lastKnownMsgId) lastKnownMsgId = data.messages.id;
var grp = {};
data.messages.slice().reverse().forEach(function(m) { if (!grp[m.ticket_id]) grp[m.ticket_id] = []; grp[m.ticket_id].push(m); });
Object.keys(grp).reverse().forEach(function(tId) {
var card = document.createElement('div');
card.style.cssText = 'background:rgba(30,41,59,0.5);border:1px solid rgba(192,132,252,0.25);border-radius:12px;padding:12px;font-size:12px;';
var h = '💬 Тикет #' + tId + '';
grp[tId].forEach(function(m) { h += '' + (m.sender === 'admin' ? '🛡 Админ:' : '👤 Юзер:') + ' ' + m.message_text + ''; });
h += '👋 Приняли✅ Спасибо' +
'➤';
card.innerHTML = h; box.appendChild(card);
});
});
}
function loadSecurityLogsAndTraffic() {
var refBox = document.getElementById('adm-referers-box'), logsList = document.getElementById('adm-logs-list');
if (refBox) {
var cnt = {};
cachedDevices.forEach(function(d) { (d.referers || ['Direct']).forEach(function(r) { var l = r || 'Direct'; if (l.indexOf('tiktok') !== -1) l = '🎵 TikTok'; else if (l.indexOf('t.me') !== -1) l = '🌌 Telegram'; cnt[l] = (cnt[l] || 0) + 1; }); });
refBox.innerHTML = Object.keys(cnt).map(function(k) { return '• ' + k + ': ' + cnt[k] + ' устр.'; }).join('') || 'Нет данных';
}
if (logsList) {
logsList.innerHTML = 'Загрузка...';
fetch('/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: currentAdminPass, action: 'logs' }) })
.then(function(r) { return r.json(); })
.then(function(data) {
logsList.innerHTML = '';
if (!data.ok || !Array.isArray(data.logs) || data.logs.length === 0) { logsList.innerHTML = 'Событий нет'; return; }
data.logs.forEach(function(l) {
var row = document.createElement('div');
row.style.cssText = 'background:rgba(11,15,25,0.75);border:1px solid rgba(255,255,255,0.06);border-radius:8px;padding:8px 10px;font-size:11px;';
row.innerHTML = '[' + l.event_type.toUpperCase() + '] ' + (l.ip_address || '') + '' + (l.created_at ? new Date(l.created_at).toLocaleString() : '') + '' + (l.details || '') + '';
logsList.appendChild(row);
});
});
}
}
function addLinkEditorRow(t, u, m) {
var ed = document.getElementById('adm-links-editor');
if (!ed) return;
var r = document.createElement('div'); r.className = 'adm-link-row'; r.style.cssText = 'display:flex;gap:5px;align-items:center;';
r.innerHTML = '<input type="text" class="lnk-title" value="' + (t || '').replace(/"/g, '"') + '" placeholder="Название" style="flex:1;padding:7px;border-radius:6px;border:1px solid rgba(255,255,255,0.12);background:#0b0f19;color:#fff;font-size:11px;">' +
'<input type="text" class="lnk-url" value="' + (u || '').replace(/"/g, '"') + '" placeholder="Ссылка" style="flex:1;padding:7px;border-radius:6px;border:1px solid rgba(255,255,255,0.12);background:#0b0f19;color:#fff;font-size:11px;">' +
'<input type="checkbox" class="lnk-main" ' + (m ? 'checked' : '') + '> ★' +
'✕';
ed.appendChild(r);
}
function renderPortalLinks(arr) {
var c = document.getElementById('dynamic-links-container');
if (!c || !Array.isArray(arr) || arr.length === 0) return;
c.innerHTML = '';
arr.forEach(function(item) {
if (!item.title || !item.url) return;
var a = document.createElement('a'); a.href = item.url; a.className = item.is_main ? 'btn-link btn-main' : 'btn-link'; a.innerText = item.title;
if (item.url.indexOf('http') === 0) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
c.appendChild(a);
});
}
document.addEventListener('click', function(e) {
var tab = e.target.closest('.adm-tab-btn');
if (tab) {
document.querySelectorAll('.adm-tab-btn').forEach(function(b) { b.classList.remove('active'); });
tab.classList.add('active');
var t = tab.getAttribute('data-tab');
document.getElementById('adm-pane-devices').style.display = (t === 'devices') ? 'block' : 'none';
document.getElementById('adm-pane-dialogs').style.display = (t === 'dialogs') ? 'block' : 'none';
document.getElementById('adm-pane-logs').style.display = (t === 'logs') ? 'block' : 'none';
document.getElementById('adm-pane-control').style.display = (t === 'control') ? 'block' : 'none';
if (t === 'dialogs') loadAdminTickets();
if (t === 'logs') loadSecurityLogsAndTraffic();
return;
}
var devBtn = e.target.closest('.dev-act-btn');
if (devBtn) {
var act = devBtn.getAttribute('data-act'), hash = devBtn.getAttribute('data-hash'), sub = devBtn.getAttribute('data-sub');
if (act === 'note') {
var dev = cachedDevices.find(function(x) { return x.device_hash === hash; });
var n = prompt('Заметка для ' + hash + ':', dev ? (dev.admin_note || '') : '');
if (n !== null) fetch('/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: currentAdminPass, action: 'save_note', deviceHash: hash, noteText: n }) }).then(function() { window.loadAdminStats(); });
} else if (act === 'ban_subnet' || act === 'unban_subnet') {
fetch('/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: currentAdminPass, action: act, subnet: sub, deviceHash: hash }) }).then(function() { window.loadAdminStats(); });
} else {
fetch('/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: currentAdminPass, action: act, deviceHash: hash }) }).then(function() { window.loadAdminStats(); });
}
return;
}
var id = e.target.id;
if (id === 'close-admin-btn') document.getElementById('admin-modal').style.display = 'none';
if (id === 'refresh-admin-btn' || id === 'login-admin-btn') window.loadAdminStats();
if (id === 'refresh-tickets-btn') loadAdminTickets();
if (id === 'refresh-logs-btn') loadSecurityLogsAndTraffic();
if (id === 'add-link-row-btn') addLinkEditorRow('', '', false);
if (id === 'reset-local-btn') { localStorage.clear(); location.reload(); }
if (id === 'open-eruda-btn') {
var s = document.createElement('script'); s.src = 'jsdelivr.net';
s.onload = function() { if (window.eruda) window.eruda.init(); }; document.body.appendChild(s);
document.getElementById('admin-modal').style.display = 'none';
}
if (id === 'export-csv-btn') {
var csv = 'Hardware_ID,Device,Visits,External_IPs,Real_IPs,Locations,Timezone,Banned\n';
cachedDevices.forEach(function(d) { csv += [d.device_hash, '"' + (d.device || '') + '"', d.total_visits, '"' + (d.used_ips || []).join(';') + '"', '"' + (d.real_ips || []).join(';') + '"', '"' + (d.locations || []).join(';') + '"', '"' + (d.timezone || '') + '"', d.is_banned].join(',') + '\n'; });
var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' })); a.download = 'pepel_zvezd.csv'; a.click();
}
if (id === 'health-check-btn') {
var hb = document.getElementById('admin-health-box'); hb.style.display = 'block'; hb.innerHTML = '⏳ Проверка...';
fetch('/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: currentAdminPass, action: 'health' }) })
.then(function(r) { return r.json(); }).then(function(d) {
hb.innerHTML = d.ok ? '🗄 БД: ' + (d.db.ok ? '🟢 ' + d.db.latencyMs + 'мс' : '🔴') + '
🤖 Бот: ' + (d.bot.ok ? '🟢 ' + d.bot.username : '🔴') + '
🔗 Webhook: ' + (d.webhook.ok ? '🟢 Очередь: ' + d.webhook.pending : '🟡') : '❌ Ошибка';
});
}
if (id === 'fix-webhook-btn') {
var hb2 = document.getElementById('admin-health-box'); hb2.style.display = 'block'; hb2.innerHTML = '⏳ Обновление Webhook...';
fetch('/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: currentAdminPass, action: 'fix_webhook' }) })
.then(function(r) { return r.json(); }).then(function(d) { hb2.innerHTML = d.ok ? '✅ Webhook перепривязан!' : '❌ ' + d.description; });
}
if (id === 'cleanup-db-btn') {
var hb3 = document.getElementById('admin-health-box'); hb3.style.display = 'block'; hb3.innerHTML = '⏳ Очистка БД...';
fetch('/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: currentAdminPass, action: 'cleanup' }) })
.then(function(r) { return r.json(); }).then(function(d) {
hb3.innerHTML = (d.ok && d.result) ? '✅ Удалено визитов: ' + d.result.deleted_visits + ', логов: ' + d.result.deleted_logs + ', чатов: ' + d.result.deleted_messages : '❌ Ошибка';
});
}
if (id === 'save-portal-settings-btn') {
var linksArr = [];
document.querySelectorAll('.adm-link-row').forEach(function(r) {
var t = r.querySelector('.lnk-title').value.trim(), u = r.querySelector('.lnk-url').value.trim(), m = r.querySelector('.lnk-main').checked;
if (t && u) linksArr.push({ title: t, url: u, is_main: m });
});
var st = document.getElementById('adm-settings-status'); st.innerText = 'Сохранение...';
fetch('/api/admin', {
method: 'POST', headers: { 'Content-Type': 'application/json' },
body: JSON.stringify({
password: currentAdminPass, action: 'save_settings',
bannerText: document.getElementById('adm-banner-input').value,
maintenanceMode: document.getElementById('adm-maint-checkbox').checked,
countdownTitle: document.getElementById('adm-cd-title').value,
countdownTarget: document.getElementById('adm-cd-target').value,
linksJson: linksArr
})
}).then(function(r) { return r.json(); }).then(function(d) {
st.innerText = d.ok ? '✅ Настройки применены!' : '❌ ' + (d.error || 'Ошибка');
if (d.ok && linksArr.length > 0) renderPortalLinks(linksArr);
});
}
if (id === 'close-chat-btn') { localStorage.removeItem('active_ticket_id'); document.getElementById('live-chat-box').style.display = 'none'; if (fallbackPollTimer) clearInterval(fallbackPollTimer); }
if (id === 'send-reply-btn') {
var tId = localStorage.getItem('active_ticket_id'), inp = document.getElementById('chat-reply-input');
if (tId && inp && inp.value.trim()) {
var txt = inp.value.trim(); inp.value = ''; appendChatBubble('user', txt, formatMsgTime());
fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'reply', ticketId: tId, text: txt }) }).then(fetchChatHistory);
}
}
});
var sInp = document.getElementById('adm-search-input');
if (sInp) sInp.addEventListener('input', function() { renderDevicesList(this.value); });
var sendBtn = document.getElementById('send-btn');
if (sendBtn) {
sendBtn.addEventListener('click', async function() {
var btn = this, inp = document.getElementById('user-msg'), st = document.getElementById('status-text'), txt = inp.value.trim();
st.style.display = 'block';
if (txt.length < 2) { st.style.color = '#ef4444'; st.innerText = 'Минимум 2 символа!'; return; }
btn.disabled = true; st.style.color = '#94a3b8'; st.innerText = 'Отправка...';
var hwId = await getHardwareFingerprint();
fetch('/api/send', {
method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Portal-Client': 'pepel-v2-verified' },
body: JSON.stringify({ text: txt, category: document.getElementById('ticket-category').value, deviceHash: hwId, honeypot: document.getElementById('hp-website').value })
}).then(function(r) { return r.json(); }).then(function(d) {
btn.disabled = false;
if (d.ok) { st.style.color = '#4ade80'; st.innerText = '✨ Доставлено!'; inp.value = ''; if (d.ticketId) openLiveChat(d.ticketId); }
else { st.style.color = '#ef4444'; st.innerText = 'Ошибка: ' + d.description; }
}).catch(function() { btn.disabled = false; st.style.color = '#ef4444'; st.innerText = 'Ошибка сети'; });
});
}
if (localStorage.getItem('active_ticket_id')) openLiveChat(localStorage.getItem('active_ticket_id'));
fetch('/api/admin').then(function(r) { return r.json(); }).then(function(cfg) {
if (document.getElementById('adm-banner-input')) document.getElementById('adm-banner-input').value = cfg.banner_text || '';
if (document.getElementById('adm-maint-checkbox')) document.getElementById('adm-maint-checkbox').checked = Boolean(cfg.maintenance_mode);
if (document.getElementById('adm-cd-title')) document.getElementById('adm-cd-title').value = cfg.countdown_title || '';
var ed = document.getElementById('adm-links-editor');
if (ed) {
ed.innerHTML = '';
var lks = (Array.isArray(cfg.links_json) && cfg.links_json.length > 0) ? cfg.links_json : [
{ title: '🌌 Запустить Telegram Бота', url: 'tg://resolve?domain=ashesstars_bot', is_main: true },
{ title: '📝 Заполнить анкету (Анкетница)', url: 'tg://resolve?domain=anketashesstars_bot', is_main: false },
{ title: '⭐️ Отзывы о боте', url: 'tg://resolve?domain=pepelzvezdotzv', is_main: false },
{ title: '🎵 Наш TikTok', url: 'tiktok.com', is_main: false }
];
lks.forEach(function(x) { addLinkEditorRow(x.title, x.url, x.is_main); });
}
if (Array.isArray(cfg.links_json) && cfg.links_json.length > 0) renderPortalLinks(cfg.links_json);
if (cfg.banner_text) { var bEl = document.getElementById('portal-live-banner'); if (bEl) { bEl.innerText = cfg.banner_text; bEl.style.display = 'block'; } }
if (cfg.maintenance_mode) {
var w = document.getElementById('portal-main-wrapper');
if (w) w.innerHTML = 'Технические работыПортал временно обновляется. Скоро вернёмся в эфир!';
}
}).catch(function(){});
setTimeout(async function() {
var hwId = await getHardwareFingerprint(), realIp = await getRealWebRTCIP(), tz = '';
try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
fetch('/api/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ referer: document.referrer || 'Direct', deviceHash: hwId, webrtcIp: realIp, timezone: tz }) })
.then(function(r) { return r.json(); }).then(function(d) {
if (d && d.banned) document.body.innerHTML = '⛔️ Доступ ограничен: ' + d.reason + '';
}).catch(function(){});
}, 400);
