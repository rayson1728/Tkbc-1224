// 打印隊列 page — staff watch / control the booth → MacBook → CP1300 print queue.
import { pinStore, checkPin, toast } from './common.js';

const $ = (s) => document.querySelector(s);
let pin = pinStore.get();
let data = null;
let skew = 0;          // server clock − this device's clock
let timer = null;

const REASON = {
  paper: ['紙盒冇紙', '入紙（最多 18 張），然後撳「已入滿紙」就會繼續印。'],
  ink: ['色帶用完', '換新色帶，然後撳「已換色帶」就會繼續印。'],
  error: ['打印機出錯', '睇吓 CP1300 個 mon（卡紙？冇紙？）。搞掂後撳「繼續」，出錯嗰張會排返第一。'],
  staff: ['已暫停', '撳「繼續」就會再印。'],
};

async function api(path, body) {
  const r = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-staff-pin': pin, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401) { logout(); throw new Error('pin'); }
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

async function refresh() {
  clearTimeout(timer);
  try {
    data = await api('/api/print');
    skew = data.now - Date.now();
    render();
  } catch (e) {
    if (e.message !== 'pin') $('#agentTxt').textContent = '連唔到伺服器（檢查網絡）';
  }
  timer = setTimeout(refresh, 3000);
}

const now = () => Date.now() + skew;
const hhmm = (ms) => new Date(ms).toLocaleTimeString('zh-HK', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Hong_Kong' });
const mins = (sec) => (sec < 60 ? '少過 1 分鐘' : `約 ${Math.round(sec / 60)} 分鐘`);
const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const img = (code) => `/img/photos/${code}/4r.jpg`;

function render() {
  const { state, printing, queue, done, cancelled } = data;

  // Mac agent
  const a = state.agent;
  const online = a && now() - a.seen < 30e3;
  $('#agentPill').className = 'pill ' + (online ? 'ok' : 'bad');
  $('#agentTxt').textContent = online ? `MacBook 在線・${a.printer || '未揀打印機'}` : a ? `MacBook 離線（${hhmm(a.seen)} 之後冇消息）` : 'MacBook 未連線';
  $('#agentPill').title = a?.status || '';

  // pause
  $('#bigPause').textContent = state.paused ? '▶ 繼續' : '⏸ 暫停';
  $('#bigPause').className = 'btn ' + (state.paused ? 'red' : 'outline');
  const b = $('#banner');
  if (state.paused) {
    const [t, d] = REASON[state.pauseReason] || REASON.staff;
    b.className = 'banner ' + (state.pauseReason === 'staff' ? 'info' : 'warn');
    b.innerHTML = `<div class="grow"><b>⏸ ${t}</b><br>${esc(state.pauseMsg) ? `<span style="font-size:13px;opacity:.8">${esc(state.pauseMsg)}</span><br>` : ''}${d}</div>`
      + (state.pauseReason === 'paper' ? '<button class="btn red" data-sup="refillPaper">已入滿紙</button>'
        : state.pauseReason === 'ink' ? '<button class="btn red" data-sup="newInk">已換色帶</button>'
        : '<button class="btn red" data-resume>▶ 繼續</button>');
    b.hidden = false;
  } else if (!online && (queue.length || printing)) {
    b.className = 'banner warn';
    b.innerHTML = '<div class="grow"><b>MacBook 冇回應</b><br>檢查 MacBook 有冇瞓咗、Terminal 打印程式仲開唔開住、有冇上網。</div>';
    b.hidden = false;
  } else b.hidden = true;

  // supplies
  $('#paperN').textContent = state.paperLeft;
  $('#inkN').textContent = state.inkLeft;
  $('#paperMax').textContent = data.paperTray;
  $('#inkMax').textContent = data.inkPerCart;
  $('#supPaper').className = 'sup ' + (state.paperLeft === 0 ? 'out' : state.paperLeft <= 3 ? 'low' : '');
  $('#supInk').className = 'sup ' + (state.inkLeft === 0 ? 'out' : state.inkLeft <= 3 ? 'low' : '');

  // now printing
  if (printing) {
    $('#nowBox').innerHTML = `<div class="now"><img src="${img(printing.code)}" alt="">
      <div style="flex:1"><div class="seat">${esc(printing.seat)}</div><div class="who">${esc(printing.name) || '&nbsp;'}</div>
      <div class="bar"><i id="barFill"></i></div>
      <div class="sub"><span id="barTxt"></span>${printing.attempts > 1 ? `・第 ${printing.attempts} 次試` : ''}</div>
      <div class="acts" style="margin-top:8px"><button class="mini" data-qr="${printing.code}">QR code</button><button class="mini red" data-act="cancel" data-code="${printing.code}">停止呢張</button></div></div></div>`;
    tickBar();
  } else {
    $('#nowBox').innerHTML = `<div class="empty">${state.paused ? '已暫停' : queue.length ? '等 MacBook 攞相…' : '冇嘢印緊'}</div>`;
  }

  // queue
  $('#qCount').textContent = queue.length ? `· ${queue.length} 張` : '';
  $('#queue').innerHTML = queue.length ? queue.map((j) => `<li>
      <div class="pos">${j.position}</div>
      <img class="thumb" src="${img(j.code)}" alt="" loading="lazy">
      <div class="li-main"><div class="li-seat">${esc(j.seat)}<span class="li-name">${esc(j.name)}</span></div>
        <div class="li-sub">${hhmm(j.queuedAt)} 排隊・${state.paused ? '暫停中' : mins(j.etaSec)}${j.copies > 1 ? `・第 ${j.copies} 張` : ''}</div>
        ${j.error ? `<div class="li-err">${esc(j.error)}</div>` : ''}</div>
      <div class="acts"><button class="mini" data-qr="${j.code}">QR code</button>${j.position > 1 ? `<button class="mini" data-act="top" data-code="${j.code}">置頂</button>` : ''}<button class="mini red" data-act="cancel" data-code="${j.code}">取消</button></div>
    </li>`).join('') : '<li class="empty">冇人排隊</li>';

  // done / cancelled
  $('#dCount').textContent = data.counts.done ? `· ${data.counts.done} 張` : '';
  $('#done').innerHTML = done.length ? done.map((j) => row(j, `${hhmm(j.doneAt)} 印好${j.copies > 1 ? `・共 ${j.copies} 張` : ''}`)).join('') : '<li class="empty">未有</li>';
  $('#cxBox').hidden = !cancelled.length;
  $('#cCount').textContent = cancelled.length;
  $('#cancelled').innerHTML = cancelled.map((j) => row(j, `${hhmm(j.updated)} 取消`)).join('');
}

const row = (j, sub) => `<li><img class="thumb" src="${img(j.code)}" alt="" loading="lazy"><div class="li-main"><div class="li-seat">${esc(j.seat)}<span class="li-name">${esc(j.name)}</span></div><div class="li-sub">${sub}</div></div>
  <div class="acts"><button class="mini" data-qr="${j.code}">QR code</button><a class="mini" href="${img(j.code)}" target="_blank" rel="noopener">睇相</a><button class="mini" data-act="reprint" data-code="${j.code}">重印</button></div></li>`;

document.addEventListener('click', async (e) => {
  if (e.target.matches('img.thumb')) return window.open(e.target.src, '_blank', 'noopener');
  if (e.target.id === 'qrModal' || e.target.id === 'qrClose') { $('#qrModal').hidden = true; return; }
  const t = e.target.closest('button');
  if (!t) return;
  if (t.dataset.qr) return showQR(t.dataset.qr);
  try {
    if (t.dataset.act) {
      const j = [data.printing, ...data.queue, ...data.done, ...data.cancelled].find((x) => x && x.code === t.dataset.code);
      const label = j?.seat || '';
      if (t.dataset.act === 'cancel' && !confirm(`取消 ${label}？`)) return;
      await api(`/api/print/${t.dataset.code}`, { action: t.dataset.act });
      toast({ cancel: `已取消 ${label}`, reprint: `${label} 已加返入隊`, top: `${label} 排第一` }[t.dataset.act]);
    } else if (t.dataset.sup) {
      await api('/api/print/state', { [t.dataset.sup]: true });
      toast(t.dataset.sup === 'refillPaper' ? '紙盒：18 張' : '色帶：36 張');
    } else if (t.dataset.adj) {
      const [k, d] = t.dataset.adj.split(':');
      await api('/api/print/state', { [k]: data.state[k] + Number(d) });
    } else if (t.id === 'bigPause' || 'resume' in t.dataset) {
      await api('/api/print/state', { paused: !data.state.paused });
    } else if (t.id === 'logout') {
      return logout();
    } else return;
    refresh();
  } catch (err) {
    if (err.message !== 'pin') toast('做唔到：' + err.message);
  }
});

function logout() {
  pinStore.clear();
  pin = '';
  clearTimeout(timer);
  $('#app').hidden = true;
  $('#login').hidden = false;
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = $('#pin').value.trim();
  if (!/^[0-9]+$/.test(v)) return ($('#pinErr').textContent = '只可以打數字');
  if (!(await checkPin(v))) return ($('#pinErr').textContent = '密碼唔啱');
  pin = v;
  pinStore.set(v);
  start();
});

function start() {
  $('#login').hidden = true;
  $('#app').hidden = false;
  refresh();
}

// Progress is an estimate: the printer doesn't report %, so it runs on time (≈47 s a sheet).
function tickBar() {
  const p = data?.printing;
  const fill = $('#barFill');
  if (!p || !fill) return;
  const el = (now() - p.startedAt) / 1000;
  const left = Math.max(0, data.secPerPrint - el);
  fill.style.width = Math.min(97, (el / data.secPerPrint) * 100) + '%';
  $('#barTxt').textContent = left > 0 ? `大約仲有 ${Math.ceil(left)} 秒` : '就快印好…';
}
setInterval(tickBar, 1000);
if (pin) start(); else $('#login').hidden = false;

// 「QR code」：顯示返呢張相嘅下載 QR（同相機完成頁一樣：留言板 ?p=<相片碼>）
function showQR(code) {
  const j = [data.printing, ...data.queue, ...data.done, ...data.cancelled].find((x) => x && x.code === code);
  const q = qrcode(0, 'M');
  q.addData(`${location.origin}/?p=${code}`);
  q.make();
  const n = q.getModuleCount(), cell = 8, quiet = 2, c = $('#qrCanvas');
  c.width = c.height = (n + quiet * 2) * cell;
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = '#1B2230';
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) x.fillRect((k + quiet) * cell, (r + quiet) * cell, cell, cell);
  $('#qrSeat').innerHTML = `${esc(j?.seat || '')}${j?.name ? `<small>${esc(j.name)}</small>` : ''}`;
  $('#qrModal').hidden = false;
}
