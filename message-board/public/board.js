import { toast, pinStore, checkPin, eventName } from './common.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const state = { events: [], now: Date.now(), tab: null, notes: [], cursor: null, loading: false, done: false, testPin: '' };

// ---------- my booth photos (?p=code) ----------
const MINE_KEY = 'board.myPhotos';
const mine = {
  list() { try { return JSON.parse(localStorage.getItem(MINE_KEY) || '[]'); } catch { return []; } },
  add(code) { const l = mine.list().filter((c) => c !== code); l.unshift(code); try { localStorage.setItem(MINE_KEY, JSON.stringify(l.slice(0, 10))); } catch {} },
};
const incoming = params.get('p');
if (incoming && /^[A-Za-z0-9_-]{6,40}$/.test(incoming)) mine.add(incoming);
if (params.has('p')) {
  params.delete('p');
  history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : '') + location.hash);
}

// ---------- tabs ----------
async function init() {
  try {
    const r = await (await fetch('/api/auth')).json();
    state.events = r.events; state.now = r.now;
  } catch { state.events = [{ id: '1213', label: '12月13日', start: 0 }, { id: '1224', label: '平安夜', start: 0 }]; }

  if (params.get('test') === '1') {
    let pin = pinStore.get();
    if (!pin || !(await checkPin(pin).catch(() => false))) pin = (prompt('同工密碼') || '').replace(/\D/g, '');
    if (pin && (await checkPin(pin).catch(() => false))) { pinStore.set(pin); state.testPin = pin; }
    else toast('密碼唔啱，睇唔到測試資料');
  }

  const started = state.events.filter((e) => state.now >= e.start);
  let tab = (started.at(-1) || state.events[0]).id;
  if (state.testPin) tab = 'test';
  renderTabs();
  $('#mine').hidden = !mine.list().length;

  if (incoming) {
    const info = await openPhotoCard(incoming);
    if (info?.event && (info.event !== 'test' || state.testPin)) tab = info.event;
  }
  selectTab(tab);
}

function renderTabs() {
  const tabs = state.events.map((e) => ({ id: e.id, text: `✈ ${e.id} · ${e.label}` }));
  if (state.testPin) tabs.push({ id: 'test', text: '測試' });
  $('#tabs').innerHTML = tabs.map((t) => `<button role="tab" data-id="${t.id}" class="${t.id === 'test' ? 'test' : ''}" type="button">${t.text}</button>`).join('');
  $('#tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) selectTab(b.dataset.id); };
}

function selectTab(id) {
  state.tab = id;
  for (const b of $('#tabs').children) b.setAttribute('aria-selected', String(b.dataset.id === id));
  $('#testbar').hidden = id !== 'test';
  state.notes = []; state.cursor = null; state.done = false;
  $('#board').innerHTML = '';
  loadMore();
}

// ---------- board ----------
async function loadMore() {
  if (!state.tab || state.loading || state.done) return;
  state.loading = true;
  const tab = state.tab;
  try {
    const q = new URLSearchParams({ event: tab });
    if (state.cursor) q.set('cursor', state.cursor);
    const res = await fetch('/api/notes?' + q, { headers: state.testPin ? { 'x-staff-pin': state.testPin } : {} });
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    if (tab !== state.tab) return void setTimeout(loadMore);
    const start = state.notes.length;
    state.notes.push(...data.notes);
    state.cursor = data.cursor;
    state.done = !data.cursor;
    appendNotes(data.notes, start);
    if (!state.notes.length) showEmpty();
  } catch {
    toast('載入唔到，請檢查網絡');
  } finally {
    state.loading = false;
  }
  if (tab !== state.tab) return loadMore();
  // keep filling if the sentinel is still on screen
  if (!state.done && $('#more').getBoundingClientRect().top < innerHeight + 400) loadMore();
}

function hash(str) { let h = 2166136261; for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967295; }

function appendNotes(notes, start) {
  const frag = document.createDocumentFragment();
  notes.forEach((n, k) => {
    const r1 = hash(n.id), r2 = hash(n.id + 'y');
    const el = document.createElement('button');
    el.className = 'note';
    el.type = 'button';
    el.style.transform = `rotate(${(r1 * 9 - 4.5).toFixed(1)}deg) translateY(${Math.round(r2 * 16 - 4)}px)`;
    el.setAttribute('aria-label', '睇大留言');
    const ratio = n.w && n.h ? `aspect-ratio:${n.w}/${n.h};` : '';
    el.innerHTML = `<img src="${n.url}" alt="留言紙" loading="lazy" style="${ratio}">`;
    el.onclick = () => openLb(start + k);
    frag.append(el);
  });
  $('#board').append(frag);
}

function showEmpty() {
  const ev = state.events.find((e) => e.id === state.tab);
  const future = ev && state.now < ev.start;
  $('#board').innerHTML = `<div class="empty">${future ? `<b>${ev.label}見！ ✦</b>到時呢度會貼滿大家嘅留言` : state.tab === 'test' ? '冇測試資料' : '<b>仲未有留言</b>第一張就快貼上嚟'}</div>`;
}

new IntersectionObserver((es) => { if (es[0].isIntersecting) loadMore(); }, { rootMargin: '600px' }).observe($('#more'));

// ---------- test tools ----------
$('#clearTest').onclick = async () => {
  if (!confirm('清走全部測試留言同測試相？')) return;
  const r = await fetch('/api/test', { method: 'DELETE', headers: { 'x-staff-pin': state.testPin } }).catch(() => null);
  if (r?.ok) { const d = await r.json(); toast(`清走咗 ${d.removed} 個檔案`); selectTab('test'); }
  else toast('清唔到，再試一次');
};

// ---------- lightbox with pinch zoom + swipe ----------
const lb = $('#lb'), img = $('#lbImg');
let idx = 0, z = { s: 1, x: 0, y: 0 };
function applyZ(anim) {
  img.style.transition = anim ? 'transform .2s' : 'none';
  img.style.transform = `translate(-50%,-50%) translate(${z.x}px,${z.y}px) scale(${z.s})`;
}
function openLb(i) {
  idx = i; z = { s: 1, x: 0, y: 0 };
  img.src = state.notes[i].url;
  applyZ();
  lb.hidden = false;
  document.body.style.overflow = 'hidden';
  $('#lbPrev').hidden = i === 0;
  $('#lbNext').hidden = i >= state.notes.length - 1 && state.done;
  if (i >= state.notes.length - 3) loadMore();
}
function closeLb() { lb.hidden = true; document.body.style.overflow = ''; }
function go(d) {
  const j = idx + d;
  if (j < 0 || j >= state.notes.length) { z.x = 0; applyZ(true); return; }
  openLb(j);
}
$('#lbClose').onclick = closeLb;
$('#lbPrev').onclick = () => go(-1);
$('#lbNext').onclick = () => go(1);
addEventListener('keydown', (e) => {
  if (lb.hidden) return;
  if (e.key === 'Escape') closeLb();
  if (e.key === 'ArrowLeft') go(-1);
  if (e.key === 'ArrowRight') go(1);
});
lb.addEventListener('wheel', (e) => { e.preventDefault(); z.s = Math.min(5, Math.max(1, z.s * (e.deltaY < 0 ? 1.15 : 0.87))); if (z.s === 1) z.x = z.y = 0; applyZ(); }, { passive: false });

const ptrs = new Map();
let g = null, lastTap = 0;
lb.addEventListener('pointerdown', (e) => {
  if (e.target.closest('.lbBtn')) return;
  lb.setPointerCapture(e.pointerId);
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  g = { start: [...ptrs.values()].map((p) => ({ ...p })), z0: { ...z }, moved: false, onImg: e.target === img };
});
lb.addEventListener('pointermove', (e) => {
  if (!ptrs.has(e.pointerId) || !g) return;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const now = [...ptrs.values()];
  if (now.length >= 2 && g.start.length >= 2) {
    const d0 = Math.hypot(g.start[0].x - g.start[1].x, g.start[0].y - g.start[1].y);
    const d1 = Math.hypot(now[0].x - now[1].x, now[0].y - now[1].y);
    z.s = Math.min(5, Math.max(1, g.z0.s * (d1 / (d0 || 1))));
    g.moved = true;
  } else if (now.length === 1) {
    const dx = now[0].x - g.start[0].x, dy = now[0].y - g.start[0].y;
    if (Math.abs(dx) + Math.abs(dy) > 6) g.moved = true;
    if (g.z0.s > 1) { z.x = g.z0.x + dx; z.y = g.z0.y + dy; }
    else { z.x = dx; z.y = 0; }
  }
  applyZ();
});
const end = (e) => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.delete(e.pointerId);
  if (!g) return;
  if (ptrs.size) { g = { start: [...ptrs.values()].map((p) => ({ ...p })), z0: { ...z }, moved: true, onImg: true }; return; }
  if (z.s <= 1.02 && g.z0.s <= 1) {
    if (z.x > 60) return go(-1);
    if (z.x < -60) return go(1);
  }
  if (!g.moved) {
    const t = Date.now();
    if (g.onImg && t - lastTap < 300) { z = z.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2.5, x: 0, y: 0 }; applyZ(true); lastTap = 0; g = null; return; }
    lastTap = t;
    if (!g.onImg) { g = null; return closeLb(); }
  }
  if (z.s <= 1.02) z = { s: 1, x: 0, y: 0 };
  applyZ(true);
  g = null;
};
lb.addEventListener('pointerup', end);
lb.addEventListener('pointercancel', end);

// ---------- photo card ----------
$('#mine').onclick = () => openPhotoCard(mine.list()[0]);
$('#pc').onclick = (e) => { if (e.target.id === 'pc') closeCard(); };
function closeCard() { $('#pc').hidden = true; document.body.style.overflow = ''; }

async function openPhotoCard(code) {
  const card = $('#pcCard');
  const codes = mine.list();
  const pick = codes.length > 1
    ? `<div class="pick">${codes.map((c, i) => `<button type="button" data-c="${c}" class="${c === code ? 'on' : ''}">第 ${codes.length - i} 次</button>`).join('')}</div>`
    : '';
  card.innerHTML = `<div class="spinner" style="border-color:#ddd;border-top-color:var(--gold)"></div>`;
  $('#pc').hidden = false;
  document.body.style.overflow = 'hidden';
  $('#mine').hidden = false;
  let info = null;
  try {
    const r = await fetch(`/api/photo/${encodeURIComponent(code)}`);
    if (r.ok) info = await r.json();
  } catch {}
  if (!info) {
    card.innerHTML = `${pick}<div class="tag">✈ Boarding pass</div><h2>你嘅相仲未準備好</h2>
      <p style="font-size:14px;line-height:1.7;color:#555">可能仲上載緊。遲啲撳右上角「🎫 我嘅相」再睇，唔使再掃 QR。</p>
      <button class="close" type="button">睇留言板 ↓</button>`;
  } else {
    const seat = info.seat ? ` · SEAT ${info.seat}` : '';
    const flight = info.event === 'test' ? '測試' : `FLIGHT ${info.event}`;
    const until = new Date(Date.parse(info.created) + 60 * 864e5).toLocaleDateString('zh-HK', { year: 'numeric', month: 'long', day: 'numeric' });
    const base = `xingguang-${info.seat || code}`;
    card.innerHTML = `${pick}<div class="tag">✈ ${flight}${seat}</div><h2>你嘅尋星之旅相</h2>
      ${info.pass ? `<img class="pass" src="${info.pass}" alt="4R 登機證">` : ''}
      ${info.photos.length ? `<div class="thumbs">${info.photos.map((p) => `<img src="${p}" alt="相">`).join('')}</div>` : ''}
      <div class="stack" style="margin-top:16px">
        ${info.pass ? `<button class="btn red" type="button" data-dl="4r">⬇ 儲存 4R 登機證</button>` : ''}
        ${info.photos.length ? `<button class="btn ghost" type="button" data-dl="all">⬇ 儲存 ${info.photos.length} 張原相</button>` : ''}
      </div>
      <div class="small">相片保留 60 日（至 ${until}）・記得儲低！</div>
      <button class="close" type="button">睇留言板 ↓</button>`;
    card.querySelectorAll('[data-dl]').forEach((b) => {
      b.onclick = () => save(b.dataset.dl === '4r' ? [[info.pass, `${base}-4r.jpg`]] : info.photos.map((p, i) => [p, `${base}-${i + 1}.jpg`]));
    });
  }
  card.querySelector('.close').onclick = closeCard;
  card.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => openPhotoCard(b.dataset.c)));
  return info;
}

async function save(list) {
  try {
    const files = await Promise.all(list.map(async ([url, name]) => new File([await (await fetch(url)).blob()], name, { type: 'image/jpeg' })));
    if (navigator.canShare?.({ files }) && matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ files });
      return;
    }
    for (const f of files) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(f); a.download = f.name;
      document.body.append(a); a.click(); a.remove();
      await new Promise((r) => setTimeout(r, 400));
    }
  } catch (e) {
    if (e?.name !== 'AbortError') toast('儲存唔到，可以長按張相儲存');
  }
}

init();
