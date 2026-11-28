var isAdminUnlocked = false;

if (window.top !== window.self) {
    window.top.location = window.self.location;
}

document.addEventListener('contextmenu', function(e) {
    if (isAdminUnlocked) return;
    if (e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'INPUT') {
        e.preventDefault();
    }
});

document.addEventListener('keydown', function(e) {
    if (isAdminUnlocked) return;
    var key = e.key ? e.key.toUpperCase() : '';
    var isCtrlOrCmd = e.ctrlKey || e.metaKey;
    if (
        e.keyCode === 123 ||
        (isCtrlOrCmd && e.shiftKey && (key === 'I' || key === 'J' || key === 'C')) ||
        (isCtrlOrCmd && (key === 'U' || key === 'S'))
    ) {
        e.preventDefault();
        e.stopPropagation();
        return false;
    }
}, true);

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
            setTimeout(function() { try { pc.close(); } catch (e) {} resolve(foundIp); }, 1200);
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
var cachedDevices = [];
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
        if (starClicks >= 5) { starClicks = 0; openAdminModal(); }
        setTimeout(function() { starClicks = 0; }, 2500);
    });
}
document.querySelectorAll('.adm-tab-btn').forEach(function(tabBtn) {
    tabBtn.addEventListener('click', function() {
        document.querySelectorAll('.adm-tab-btn').forEach(function(b) { b.classList.remove('active'); });
        this.classList.add('active');
        var target = this.getAttribute('data-tab');
        document.getElementById('adm-pane-devices').style.display = (target === 'devices') ? 'block' : 'none';
        document.getElementById('adm-pane-dialogs').style.display = (target === 'dialogs') ? 'block' : 'none';
        document.getElementById('adm-pane-logs').style.display = (target === 'logs') ? 'block' : 'none';
        document.getElementById('adm-pane-control').style.display = (target === 'control') ? 'block' : 'none';
        if (target === 'dialogs') loadAdminTickets();
        if (target === 'logs') loadSecurityLogsAndTraffic();
    });
});

window.toggleBan = function(hash, act) {
    fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: currentAdminPass, action: act, deviceHash: hash })
    }).then(function() { window.loadAdminStats(); });
};

window.toggleSubnetBan = function(sub, act, hash) {
    if (!sub) return;
    fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: currentAdminPass, action: act, subnet: sub, deviceHash: hash })
    }).then(function() { window.loadAdminStats(); });
};

window.editDeviceNote = function(hash, currentNote) {
    var newNote = prompt('Секретная заметка для ' + hash + ':', currentNote || '');
    if (newNote === null) return;
    fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: currentAdminPass, action: 'save_note', deviceHash: hash, noteText: newNote })
    }).then(function() { window.loadAdminStats(); });
};

function renderDevicesList(filterQuery) {
    var list = document.getElementById('admin-devices-list');
    var kpiRow = document.getElementById('adm-kpi-row');
    if (!list) return;
    list.innerHTML = '';

    var q = (filterQuery || '').toLowerCase().trim();
    var vpnCount = 0;
    var bannedCount = 0;

    cachedDevices.forEach(function(d) {
        if (d.is_banned || d.is_shadowbanned || d.is_subnet_banned) bannedCount++;
        var hasReal = Array.isArray(d.real_ips) && d.real_ips.length > 0;
        var locsStr = (d.locations || []).join(', ');
        var tzStr = d.timezone || '';
        var isVpn = hasReal || ((tzStr.indexOf('Minsk') !== -1 || tzStr.indexOf('Moscow') !== -1) && (locsStr.indexOf('BY') === -1 && locsStr.indexOf('RU') === -1 && locsStr.indexOf('Unknown') === -1));
        if (isVpn) vpnCount++;
    });

    if (kpiRow) {
        kpiRow.innerHTML =
            '<div style="background:rgba(30,41,59,0.6);padding:8px;border-radius:10px;text-align:center;"><div style="font-size:15px;font-weight:700;color:#e9d5ff;">' + cachedDevices.length + '</div><div style="font-size:10px;color:#94a3b8;">Устройств</div></div>' +
            '<div style="background:rgba(30,41,59,0.6);padding:8px;border-radius:10px;text-align:center;"><div style="font-size:15px;font-weight:700;color:#fca5a5;">' + vpnCount + '</div><div style="font-size:10px;color:#94a3b8;">Под VPN</div></div>' +
            '<div style="background:rgba(30,41,59,0.6);padding:8px;border-radius:10px;text-align:center;"><div style="font-size:15px;font-weight:700;color:#f87171;">' + bannedCount + '</div><div style="font-size:10px;color:#94a3b8;">В бане/тени</div></div>';
    }

    cachedDevices.forEach(function(d) {
        var rawSearch = [d.device_hash, d.device, d.admin_note, (d.used_ips || []).join(' '), (d.real_ips || []).join(' '), (d.locations || []).join(' ')].join(' ').toLowerCase();
        if (q && rawSearch.indexOf(q) === -1) return;

        var card = document.createElement('div');
        var borderCol = d.is_banned ? '#ef4444' : (d.is_shadowbanned ? '#a855f7' : (d.is_subnet_banned ? '#eab308' : 'rgba(255,255,255,0.08)'));
        card.style.cssText = 'background:rgba(30,41,59,0.5); border:1px solid ' + borderCol + '; border-radius:12px; padding:12px; font-size:12px;';

        var actionsHtml = '<div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end;">';
        actionsHtml += '<button type="button" onclick="editDeviceNote(\'' + d.device_hash + '\', \'' + (d.admin_note || '').replace(/'/g, '') + '\')" style="background:rgba(56,189,248,0.15);color:#bae6fd;border:1px solid rgba(56,189,248,0.3);padding:5px 7px;border-radius:6px;font-size:11px;cursor:pointer;">📝</button>';

        var firstSubnet = (Array.isArray(d.subnets) && d.subnets.length > 0) ? d.subnets[0] : '';
        if (firstSubnet) {
            actionsHtml += d.is_subnet_banned
                ? '<button type="button" onclick="toggleSubnetBan(\'' + firstSubnet + '\', \'unban_subnet\', \'' + d.device_hash + '\')" style="background:#eab308;color:#020617;border:none;padding:5px 7px;border-radius:6px;font-weight:700;font-size:11px;cursor:pointer;">🌐 Снять /24</button>'
                : '<button type="button" onclick="toggleSubnetBan(\'' + firstSubnet + '\', \'ban_subnet\', \'' + d.device_hash + '\')" style="background:rgba(234,179,8,0.2);color:#fde047;border:1px solid #eab308;padding:5px 7px;border-radius:6px;font-size:11px;cursor:pointer;">🌐 /24</button>';
        }

        if (d.is_banned || d.is_shadowbanned) {
            actionsHtml += '<button type="button" onclick="toggleBan(\'' + d.device_hash + '\', \'unban\')" style="background:#22c55e;color:#020617;border:none;padding:5px 8px;border-radius:6px;font-weight:700;font-size:11px;cursor:pointer;">Снять</button>';
        } else {
            actionsHtml += '<button type="button" onclick="toggleBan(\'' + d.device_hash + '\', \'shadowban\')" style="background:rgba(168,85,247,0.25);color:#e9d5ff;border:1px solid #c084fc;padding:5px 7px;border-radius:6px;font-size:11px;cursor:pointer;">👻 Тень</button>';
            actionsHtml += '<button type="button" onclick="toggleBan(\'' + d.device_hash + '\', \'ban\')" style="background:#ef4444;color:#fff;border:none;padding:5px 8px;border-radius:6px;font-weight:700;font-size:11px;cursor:pointer;">⛔️ Бан</button>';
        }
        actionsHtml += '</div>';

        var realIpsList = (Array.isArray(d.real_ips) && d.real_ips.length > 0) ? d.real_ips.join(', ') : '';
        var locsStr = (d.locations || []).join(', ');
        var tzStr = d.timezone || '';
        var isVpnSuspect = (tzStr.indexOf('Minsk') !== -1 || tzStr.indexOf('Moscow') !== -1) && (locsStr.indexOf('BY') === -1 && locsStr.indexOf('RU') === -1 && locsStr.indexOf('Unknown') === -1);
        var vpnBadge = (realIpsList || isVpnSuspect) ? '<span style="background:rgba(239,68,68,0.2);color:#fca5a5;border:1px solid rgba(239,68,68,0.4);padding:2px 6px;border-radius:6px;font-size:10px;margin-left:5px;">⚠️ VPN</span>' : '';
        var shadowBadge = d.is_shadowbanned ? '<span style="background:rgba(168,85,247,0.25);color:#e9d5ff;padding:2px 6px;border-radius:6px;font-size:10px;margin-left:5px;">👻 Тень</span>' : '';

        card.innerHTML =
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:6px;"><div><strong>' + d.device_hash + '</strong>' + vpnBadge + shadowBadge + '</div>' + actionsHtml + '</div>' +
            (d.admin_note ? '<div style="background:rgba(56,189,248,0.12);color:#bae6fd;padding:5px 8px;border-radius:6px;margin-bottom:6px;font-size:11px;">📌 <b>Заметка:</b> ' + d.admin_note + '</div>' : '') +
            '<div style="color:#94a3b8;line-height:1.55;">' +
                '📱 <b>Устройство:</b> ' + (d.device || 'Unknown') + ' | 👁 <b>Визитов:</b> ' + d.total_visits + '<br>' +
                '🌍 <b>Локация:</b> ' + locsStr + (tzStr ? ' | 🕒 ' + tzStr : '') + '<br>' +
                '🌐 <b>Внешний IP:</b> <span style="font-family:monospace;color:#e2e8f0;">' + (d.used_ips || []).join(', ') + '</span>' +
                (realIpsList ? '<br>🎯 <b>Реальный IP:</b> <span style="font-family:monospace;color:#4ade80;font-weight:700;">' + realIpsList + '</span>' : '') +
            '</div>';
        list.appendChild(card);
    });
}
window.loadAdminStats = function() {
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
        isAdminUnlocked = true;
        errEl.innerText = '';
        document.getElementById('admin-auth-box').style.display = 'none';
        document.getElementById('admin-content-box').style.display = 'block';
        cachedDevices = data.devices || [];
        var searchEl = document.getElementById('adm-search-input');
        renderDevicesList(searchEl ? searchEl.value : '');
    })
    .catch(function(e) { errEl.innerText = 'Ошибка: ' + e.message; });
};

var lastKnownMsgId = 0;
function playSonarPing() {
    try {
        var AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        var ctx = new AudioCtx();
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(587.33, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.18);
        gain.gain.setValueAtTime(0.12, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.45);
    } catch (e) {}
}

setInterval(function() {
    if (!isAdminUnlocked || !currentAdminPass) return;
    fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: currentAdminPass, action: 'tickets' })
    })
    .then(function(r) { return r.json(); })
    .then(function(d) {
        if (!d.ok || !Array.isArray(d.messages) || d.messages.length === 0) return;
        var latest = d.messages[0];
        if (lastKnownMsgId > 0 && latest.id > lastKnownMsgId && latest.sender === 'user') {
            playSonarPing();
            loadAdminTickets();
        }
        lastKnownMsgId = latest.id;
    }).catch(function(){});
}, 8000);

window.sendAdminTicketReply = function(tId, quickText) {
    var inp = document.getElementById('adm-reply-' + tId);
    var txt = quickText || (inp ? inp.value.trim() : '');
    if (!txt) return;
    if (inp && !quickText) inp.value = '';
    fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: currentAdminPass, action: 'admin_reply', ticketId: tId, text: txt })
    }).then(function() { loadAdminTickets(); });
};

function loadAdminTickets() {
    var box = document.getElementById('adm-tickets-list');
    if (!box) return;
    box.innerHTML = '<div style="color:#94a3b8;font-size:12px;">Загрузка диалогов...</div>';
    fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: currentAdminPass, action: 'tickets' })
    })
    .then(function(r) { return r.json(); })
    .then(function(data) {
        box.innerHTML = '';
        if (!data.ok || !Array.isArray(data.messages) || data.messages.length === 0) {
            box.innerHTML = '<div style="color:#64748b;font-size:12px;">Активных диалогов пока нет</div>';
            return;
        }
        if (data.messages[0] && data.messages[0].id > lastKnownMsgId) {
            lastKnownMsgId = data.messages[0].id;
        }
        var grouped = {};
        data.messages.slice().reverse().forEach(function(m) {
            if (!grouped[m.ticket_id]) grouped[m.ticket_id] = [];
            grouped[m.ticket_id].push(m);
        });
        Object.keys(grouped).reverse().forEach(function(tId) {
            var msgs = grouped[tId];
            var card = document.createElement('div');
            card.style.cssText = 'background:rgba(30,41,59,0.5); border:1px solid rgba(192,132,252,0.25); border-radius:12px; padding:12px; font-size:12px;';
            var html = '<div style="font-weight:700;color:#e9d5ff;margin-bottom:8px;">💬 Тикет #' + tId + '</div><div style="max-height:140px;overflow-y:auto;margin-bottom:8px;display:flex;flex-direction:column;gap:4px;">';
            msgs.forEach(function(m) {
                var isAdm = m.sender === 'admin';
                html += '<div style="color:' + (isAdm ? '#c084fc' : '#e2e8f0') + ';"><b>' + (isAdm ? '🛡 Админ:' : '👤 Юзер:') + '</b> ' + m.message_text + '</div>';
            });
            html += '</div><div style="display:flex;gap:4px;margin-bottom:8px;flex-wrap:wrap;">' +
                '<button type="button" onclick="sendAdminTicketReply(\'' + tId + '\', \'👋 Привет! Передали ваш вопрос главному админу, скоро ответим.\')" style="padding:3px 7px;border-radius:6px;border:1px solid rgba(192,132,252,0.3);background:rgba(168,85,247,0.15);color:#e9d5ff;font-size:10px;cursor:pointer;">👋 Приняли</button>' +
                '<button type="button" onclick="sendAdminTicketReply(\'' + tId + '\', \'✅ Спасибо за отзыв! Очень ценим вашу поддержку.\')" style="padding:3px 7px;border-radius:6px;border:1px solid rgba(74,222,128,0.3);background:rgba(74,222,128,0.1);color:#86efac;font-size:10px;cursor:pointer;">✅ Спасибо за отзыв</button>' +
                '</div><div style="display:flex;gap:6px;"><input type="text" id="adm-reply-' + tId + '" placeholder="Написать свой ответ..." style="flex:1;padding:7px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.12);background:#0b0f19;color:#fff;font-size:12px;"><button type="button" onclick="sendAdminTicketReply(\'' + tId + '\')" style="padding:7px 12px;border-radius:8px;border:none;background:#a855f7;color:#0b0f19;font-weight:700;cursor:pointer;">➤</button></div>';
            card.innerHTML = html;
            box.appendChild(card);
        });
    });
}

function loadSecurityLogsAndTraffic() {
    var refBox = document.getElementById('adm-referers-box');
    var logsList = document.getElementById('adm-logs-list');
    if (refBox) {
        var counts = {};
        cachedDevices.forEach(function(d) {
            (d.referers || ['Direct']).forEach(function(r) {
                var label = r || 'Direct';
                if (label.indexOf('tiktok') !== -1) label = '🎵 TikTok';
                else if (label.indexOf('t.me') !== -1 || label.indexOf('telegram') !== -1) label = '🌌 Telegram';
                counts[label] = (counts[label] || 0) + 1;
            });
        });
        var refHtml = '';
        Object.keys(counts).forEach(function(k) {
            refHtml += '<div>• <b>' + k + ':</b> ' + counts[k] + ' устр.</div>';
        });
        refBox.innerHTML = refHtml || 'Нет данных о переходах';
    }

    if (logsList) {
        logsList.innerHTML = '<div style="color:#94a3b8;">Загрузка журнала...</div>';
        fetch('/api/admin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: currentAdminPass, action: 'logs' })
        })
        .then(function(r) { return r.json(); })
        .then(function(data) {
            logsList.innerHTML = '';
            if (!data.ok || !Array.isArray(data.logs) || data.logs.length === 0) {
                logsList.innerHTML = '<div style="color:#64748b;">Событий пока нет</div>';
                return;
            }
            data.logs.forEach(function(l) {
                var row = document.createElement('div');
                row.style.cssText = 'background:rgba(11,15,25,0.75); border:1px solid rgba(255,255,255,0.06); border-radius:8px; padding:8px 10px; font-size:11px;';
                var tStr = l.created_at ? new Date(l.created_at).toLocaleString() : '';
                row.innerHTML = '<div style="display:flex;justify-content:space-between;color:#94a3b8;margin-bottom:3px;"><span><b>[' + l.event_type.toUpperCase() + ']</b> ' + (l.ip_address || '') + '</span><span>' + tStr + '</span></div>' +
                    '<div style="color:#e2e8f0;">' + (l.details || '') + '</div>';
                logsList.appendChild(row);
            });
        });
    }
}
function addLinkEditorRow(titleVal, urlVal, isMainVal) {
    var ed = document.getElementById('adm-links-editor');
    if (!ed) return;
    var row = document.createElement('div');
    row.className = 'adm-link-row';
    row.style.cssText = 'display:flex; gap:5px; align-items:center;';
    row.innerHTML =
        '<input type="text" class="lnk-title" value="' + (titleVal || '').replace(/"/g, '&quot;') + '" placeholder="Название кнопки" style="flex:1;padding:7px;border-radius:6px;border:1px solid rgba(255,255,255,0.12);background:#0b0f19;color:#fff;font-size:11px;">' +
        '<input type="text" class="lnk-url" value="' + (urlVal || '').replace(/"/g, '&quot;') + '" placeholder="Ссылка (https:// или tg://)" style="flex:1;padding:7px;border-radius:6px;border:1px solid rgba(255,255,255,0.12);background:#0b0f19;color:#fff;font-size:11px;">' +
        '<label title="Главная фиолетовая кнопка" style="font-size:11px;color:#c084fc;"><input type="checkbox" class="lnk-main" ' + (isMainVal ? 'checked' : '') + '> ★</label>' +
        '<button type="button" onclick="this.parentElement.remove()" style="background:none;border:none;color:#ef4444;font-size:14px;cursor:pointer;">✕</button>';
    ed.appendChild(row);
}

var addRowBtn = document.getElementById('add-link-row-btn');
if (addRowBtn) addRowBtn.addEventListener('click', function() { addLinkEditorRow('', '', false); });

function renderPortalLinks(linksArr) {
    var container = document.getElementById('dynamic-links-container');
    if (!container || !Array.isArray(linksArr) || linksArr.length === 0) return;
    container.innerHTML = '';
    linksArr.forEach(function(item) {
        if (!item.title || !item.url) return;
        var a = document.createElement('a');
        a.href = item.url;
        a.className = item.is_main ? 'btn-link btn-main' : 'btn-link';
        a.innerText = item.title;
        if (item.url.indexOf('http') === 0) {
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.setAttribute('referrerpolicy', 'no-referrer');
        }
        container.appendChild(a);
    });
}

function startCountdownWidget(title, targetIso) {
    var box = document.getElementById('portal-countdown-box');
    if (!box || !targetIso) return;
    var targetTime = new Date(targetIso).getTime();
    if (isNaN(targetTime) || targetTime <= Date.now()) return;

    box.style.display = 'block';
    function tick() {
        var diff = targetTime - Date.now();
        if (diff <= 0) { box.style.display = 'none'; return; }
        var d = Math.floor(diff / (1000 * 60 * 60 * 24));
        var h = Math.floor((diff / (1000 * 60 * 60)) % 24);
        var m = Math.floor((diff / 1000 / 60) % 60);
        var s = Math.floor((diff / 1000) % 60);
        box.innerHTML = '<div style="font-size:12px;color:#bae6fd;margin-bottom:4px;">⏳ ' + (title || 'До события') + '</div>' +
            '<div style="font-size:18px;font-weight:700;color:#fff;font-family:monospace;">' +
            d + 'д : ' + String(h).padStart(2, '0') + 'ч : ' + String(m).padStart(2, '0') + 'м : ' + String(s).padStart(2, '0') + 'с</div>';
    }
    tick();
    setInterval(tick, 1000);
}

var searchInp = document.getElementById('adm-search-input');
if (searchInp) searchInp.addEventListener('input', function() { renderDevicesList(this.value); });

var csvBtn = document.getElementById('export-csv-btn');
if (csvBtn) {
    csvBtn.addEventListener('click', function() {
        var csv = 'Hardware_ID,Device,Visits,External_IPs,Real_WebRTC_IPs,Locations,Timezone,Banned,Note\n';
        cachedDevices.forEach(function(d) {
            csv += [d.device_hash, '"' + (d.device || '') + '"', d.total_visits, '"' + (d.used_ips || []).join(';') + '"', '"' + (d.real_ips || []).join(';') + '"', '"' + (d.locations || []).join(';') + '"', '"' + (d.timezone || '') + '"', d.is_banned, '"' + (d.admin_note || '') + '"'].join(',') + '\n';
        });
        var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'pepel_zvezd_analytics.csv';
        a.click();
    });
}

var saveSetBtn = document.getElementById('save-portal-settings-btn');
if (saveSetBtn) {
    saveSetBtn.addEventListener('click', function() {
        var bTxt = document.getElementById('adm-banner-input').value;
        var mMode = document.getElementById('adm-maint-checkbox').checked;
        var cdTitle = document.getElementById('adm-cd-title').value;
        var cdTarget = document.getElementById('adm-cd-target').value;
        var st = document.getElementById('adm-settings-status');

        var linksArr = [];
        document.querySelectorAll('.adm-link-row').forEach(function(r) {
            var t = r.querySelector('.lnk-title').value.trim();
            var u = r.querySelector('.lnk-url').value.trim();
            var m = r.querySelector('.lnk-main').checked;
            if (t && u) linksArr.push({ title: t, url: u, is_main: m });
        });

        st.innerText = 'Сохранение...';
        fetch('/api/admin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                password: currentAdminPass,
                action: 'save_settings',
                bannerText: bTxt,
                maintenanceMode: mMode,
                countdownTitle: cdTitle,
                countdownTarget: cdTarget,
                linksJson: linksArr
            })
        }).then(function(r) { return r.json(); }).then(function(d) {
            st.innerText = d.ok ? '✅ Все настройки применены!' : '❌ ' + (d.error || 'Ошибка');
            if (d.ok && linksArr.length > 0) renderPortalLinks(linksArr);
        });
    });
}

var cleanupBtn = document.getElementById('cleanup-db-btn');
if (cleanupBtn) {
    cleanupBtn.addEventListener('click', function() {
        var hBox = document.getElementById('admin-health-box');
        hBox.style.display = 'block';
        hBox.innerHTML = '⏳ Очистка устаревших записей...';
        fetch('/api/admin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: currentAdminPass, action: 'cleanup' })
        })
        .then(function(r) { return r.json(); })
        .then(function(d) {
            if (d.ok && d.result) {
                hBox.innerHTML = '✅ <b>База очищена!</b> Удалено визитов: ' + d.result.deleted_visits + ', логов: ' + d.result.deleted_logs + ', старых сообщений: ' + d.result.deleted_messages;
            } else {
                hBox.innerHTML = '❌ Ошибка очистки';
            }
        });
    });
}

var fixWhBtn = document.getElementById('fix-webhook-btn');
if (fixWhBtn) {
    fixWhBtn.addEventListener('click', function() {
        var hBox = document.getElementById('admin-health-box');
        hBox.style.display = 'block';
        hBox.innerHTML = '⏳ Перепривязка Webhook...';
        fetch('/api/admin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: currentAdminPass, action: 'fix_webhook' })
        }).then(function(r) { return r.json(); }).then(function(d) {
            hBox.innerHTML = d.ok ? '✅ Webhook успешно перепривязан!' : '❌ ' + d.description;
        });
    });
}

var erudaBtn = document.getElementById('open-eruda-btn');
if (erudaBtn) {
    erudaBtn.addEventListener('click', function() {
        var s = document.createElement('script');
        s.src = 'https://jsdelivr.net';
        s.onload = function() { if (window.eruda) window.eruda.init(); };
        document.body.appendChild(s);
        document.getElementById('admin-modal').style.display = 'none';
    });
}

var resetLocalBtn = document.getElementById('reset-local-btn');
if (resetLocalBtn) {
    resetLocalBtn.addEventListener('click', function() { localStorage.clear(); location.reload(); });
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
if (healthBtn) healthBtn.addEventListener('click', function() {
    var hBox = document.getElementById('admin-health-box');
    if (!hBox) return;
    hBox.style.display = 'block';
    hBox.innerHTML = '<span style="color:#94a3b8;">⏳ Проверка узлов...</span>';
    fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: currentAdminPass, action: 'health' })
    })
    .then(function(r) { return r.json(); })
    .then(function(d) {
        if (!d.ok) { hBox.innerHTML = '<span style="color:#ef4444;">Ошибка: ' + (d.error || '') + '</span>'; return; }
        hBox.innerHTML =
            '🗄 <b>PostgreSQL:</b> ' + (d.db.ok ? '<span style="color:#4ade80;">🟢 OK (' + d.db.latencyMs + ' мс)</span>' : '<span style="color:#ef4444;">🔴 ' + d.db.error + '</span>') + '<br>' +
            '🤖 <b>Telegram Bot:</b> ' + (d.bot.ok ? '<span style="color:#4ade80;">🟢 ' + d.bot.username + '</span>' : '<span style="color:#ef4444;">🔴 ' + d.bot.error + '</span>') + '<br>' +
            '🔗 <b>Webhook:</b> ' + (d.webhook.ok ? '<span style="color:#4ade80;">🟢 Подключен (очередь: ' + d.webhook.pending + ')</span>' : '<span style="color:#f59e0b;">🟡 Не задан</span>');
    });
});
var loginAdminBtn = document.getElementById('login-admin-btn');
if (loginAdminBtn) loginAdminBtn.addEventListener('click', window.loadAdminStats);
var adminPassInp = document.getElementById('admin-pass-input');
if (adminPassInp) adminPassInp.addEventListener('keydown', function(e) { if (e.key === 'Enter') window.loadAdminStats(); });
var refreshAdminBtn = document.getElementById('refresh-admin-btn');
if (refreshAdminBtn) refreshAdminBtn.addEventListener('click', window.loadAdminStats);
var refreshTicketsBtn = document.getElementById('refresh-tickets-btn');
if (refreshTicketsBtn) refreshTicketsBtn.addEventListener('click', loadAdminTickets);
var refreshLogsBtn = document.getElementById('refresh-logs-btn');
if (refreshLogsBtn) refreshLogsBtn.addEventListener('click', loadSecurityLogsAndTraffic);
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
fetch('/api/admin').then(function(r) { return r.json(); }).then(function(cfg) {
var bInput = document.getElementById('adm-banner-input');
var mCheck = document.getElementById('adm-maint-checkbox');
var cdTitleInp = document.getElementById('adm-cd-title');
if (bInput) bInput.value = cfg.banner_text || '';
if (mCheck) mCheck.checked = Boolean(cfg.maintenance_mode);
if (cdTitleInp) cdTitleInp.value = cfg.countdown_title || '';
var ed = document.getElementById('adm-links-editor');
if (ed) {
ed.innerHTML = '';
var linksToEdit = Array.isArray(cfg.links_json) && cfg.links_json.length > 0 ? cfg.links_json : [
{ title: '🌌 Запустить Telegram Бота', url: 'tg://resolve?domain=ashesstars_bot', is_main: true },
{ title: '📝 Заполнить анкету (Анкетница)', url: 'tg://resolve?domain=anketashesstars_bot', is_main: false },
{ title: '⭐️ Отзывы о боте', url: 'tg://resolve?domain=pepelzvezdotzv', is_main: false },
{ title: '🎵 Наш TikTok', url: 'tiktok.com', is_main: false }
];
linksToEdit.forEach(function(item) { addLinkEditorRow(item.title, item.url, item.is_main); });
}
if (Array.isArray(cfg.links_json) && cfg.links_json.length > 0) {
renderPortalLinks(cfg.links_json);
}
if (cfg.countdown_target) {
startCountdownWidget(cfg.countdown_title, cfg.countdown_target);
}
if (cfg.banner_text) {
var bEl = document.getElementById('portal-live-banner');
if (bEl) { bEl.innerText = cfg.banner_text; bEl.style.display = 'block'; }
}
if (cfg.maintenance_mode) {
var wrap = document.getElementById('portal-main-wrapper');
if (wrap) {
wrap.innerHTML = 'Технические работыПортал «Пепел звёзд» временно обновляется. Скоро вернёмся в эфир!';
var newStar = document.getElementById('star-trigger');
if (newStar) {
newStar.addEventListener('click', function() {
starClicks++;
if (starClicks >= 5) { starClicks = 0; openAdminModal(); }
setTimeout(function() { starClicks = 0; }, 2500);
});
}
}
}
}).catch(function(){});
setTimeout(async function() {
var hwId = await getHardwareFingerprint();
var realIp = await getRealWebRTCIP();
var tz = '';
try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
fetch('/api/track', {
method: 'POST',
headers: { 'Content-Type': 'application/json' },
body: JSON.stringify({ referer: document.referrer || 'Direct', deviceHash: hwId, isBot: detectAutomationBot(), webrtcIp: realIp, timezone: tz })
})
.then(function(r) { return r.json(); })
.then(function(data) {
if (data && data.banned) {
document.body.innerHTML = '⛔️ Доступ ограничен: ' + data.reason + '';
}
}).catch(function(){});
}, 400);
