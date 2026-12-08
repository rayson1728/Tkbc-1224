import { toast, pinStore, checkPin } from './common.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const state = { events: [], now: Date.now(), tab: null, notes: [], done: false, testPin: '' };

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
  } catch { state.events = [{ id: '1213', label: '石硤尾', date: '12月13日', start: 0 }, { id: '1224', label: '飛機庫', date: '平安夜', start: 0 }]; }

  if (params.get('test') === '1') {
    let pin = pinStore.get();
    if (!pin || !(await checkPin(pin).catch(() => false))) pin = (prompt('同工密碼') || '').replace(/\D/g, '');
    if (pin && (await checkPin(pin).catch(() => false))) { pinStore.set(pin); state.testPin = pin; }
    else toast('密碼唔啱，睇唔到測試資料');
  }

  const started = state.events.filter((e) => state.now >= e.start);
  let tab = (started.at(-1) || state.events[0]).id;
  // ?f=1213 / ?f=1224：相機 QR 直接開嗰場
  const f = params.get('f');
  if (f && state.events.some((e) => e.id === f)) tab = f;
  if (state.testPin) tab = 'test';
  renderTabs();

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
  if (open) closeOpen(true);
  state.tab = id;
  for (const b of $('#tabs').children) b.setAttribute('aria-selected', String(b.dataset.id === id));
  $('#testbar').hidden = id !== 'test';
  state.notes = []; state.done = false;
  w.pos = 0; w.vel = 0; w.target = null; stopAnim();
  for (const el of slots.values()) el.remove();
  slots.clear();
  $('#empty').hidden = true;
  layout();
  loadAll(id);
}

// ---------- data: load every page so the wheel can loop ----------
async function loadAll(tab) {
  let cursor = null;
  try {
    do {
      const q = new URLSearchParams({ event: tab });
      if (cursor) q.set('cursor', cursor);
      const res = await fetch('/api/notes?' + q, { headers: state.testPin ? { 'x-staff-pin': state.testPin } : {} });
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      if (tab !== state.tab) return;
      state.notes.push(...data.notes);
      cursor = data.cursor;
      state.done = !cursor;
      render();
    } while (cursor);
  } catch {
    if (tab === state.tab) toast('載入唔到，請檢查網絡');
  }
  if (tab === state.tab) { state.done = true; render(); if (!state.notes.length) showEmpty(); }
}

function showEmpty() {
  const ev = state.events.find((e) => e.id === state.tab);
  const future = ev && state.now < ev.start;
  const el = $('#empty');
  el.innerHTML = future ? `<b>${ev.date || ev.label}見！ ✦</b>到時呢度會貼滿大家嘅留言` : state.tab === 'test' ? '冇測試資料' : '<b>仲未有留言</b>第一張就快貼上嚟';
  el.style.top = `${g.top + 30}px`;
  el.hidden = false;
}

// ---------- test tools ----------
$('#clearTest').onclick = async () => {
  if (!confirm('清走全部測試留言同測試相？')) return;
  const r = await fetch('/api/test', { method: 'DELETE', headers: { 'x-staff-pin': state.testPin } }).catch(() => null);
  if (r?.ok) { const d = await r.json(); toast(`清走咗 ${d.removed} 個檔案`); selectTab('test'); }
  else toast('清唔到，再試一次');
};

// ---------- night sky ----------
function drawSky() {
  const c = $('#sky'), dpr = Math.min(2, devicePixelRatio || 1);
  c.width = innerWidth * dpr; c.height = innerHeight * dpr;
  const x = c.getContext('2d');
  x.scale(dpr, dpr);
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const n = Math.round((innerWidth * innerHeight) / 3200);
  for (let i = 0; i < n; i++) {
    x.globalAlpha = 0.25 + rnd() * 0.6;
    x.fillStyle = rnd() < 0.12 ? '#f3d98a' : '#ffffff';
    x.beginPath(); x.arc(rnd() * innerWidth, rnd() * innerHeight * 0.85, 0.3 + rnd() * 1.1, 0, 7); x.fill();
  }
}

// ---------- wheel ----------
// Cards sit on a big circle whose centre is below the screen. Each card's top
// edge touches the circle and the card is rotated to point at the centre.
const stage = $('#stage');
const slots = new Map(); // wheel slot (can be <0 or >=n when looping) -> element
const w = { pos: 0, vel: 0, target: null, raf: 0, last: 0 };
let g = {};
const mod = (a, n) => ((a % n) + n) % n;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function layout() {
  const W = innerWidth, H = innerHeight;
  const headB = $('#head').getBoundingClientRect().bottom;
  const footH = H - $('#foot').getBoundingClientRect().top + 8;
  const avail = H - headB - footH;
  // tallest card is ch * 1.25; keep it inside the space between header and footer
  const cw = clamp(Math.min(W * 0.46, H * 0.3, (avail * 0.9) / (1.35 * 1.25)), 120, 290);
  const ch = cw * 1.35;
  const R = Math.max(cw * 3.4, W * 1.05);
  const unit = cw * 1.08; // px of travel per card
  const step = unit / R; // radians per card
  // centre the wheel band (tallest card plus the side cards' drop) between header and footer
  // every card's vertical middle sits on one circle (radius R); centre that line in the free space
  const mid = headB + Math.max(ch * 0.63 + 8, avail / 2 - R * (1 - Math.cos(step)) * 0.25);
  const top = mid - ch / 2;
  const cy = mid + R;
  const amax = Math.asin(Math.min(1, (W / 2 + cw) / R));
  g = { W, H, cw, ch, R, unit, step, top, cy, K: Math.ceil(amax / step) + 1 };
  for (const el of slots.values()) sizeCard(el);
}

const looping = () => state.done && state.notes.length >= 2 * g.K + 2;

function sizeCard(el) {
  const n = state.notes[mod(+el.dataset.i, state.notes.length)];
  const ratio = n?.w && n?.h ? n.h / n.w : 1.35;
  const h = clamp(g.cw * ratio, g.cw * 0.6, g.ch * 1.25);
  Object.assign(el.style, { width: `${g.cw}px`, height: `${h}px`, marginLeft: `${-g.cw / 2}px`, transformOrigin: `50% ${g.R + h / 2}px` });
  el.dataset.h = h;
}

function render() {
  const n = state.notes.length;
  const loop = looping();
  const seen = new Set();
  if (n) {
    for (let i = Math.ceil(w.pos - g.K); i <= Math.floor(w.pos + g.K); i++) {
      if (!loop && (i < 0 || i >= n)) continue;
      seen.add(i);
      let el = slots.get(i);
      if (!el) {
        const note = state.notes[mod(i, n)];
        el = document.createElement('div');
        el.className = 'wc';
        el.dataset.i = i;
        el.innerHTML = `<img src="${note.thumb || note.url}" alt="留言紙" draggable="false">`;
        sizeCard(el);
        stage.append(el);
        slots.set(i, el);
      }
      el.classList.toggle('gone', !!open && mod(i, n) === open.idx);
      el.style.transform = `translateY(${g.cy - g.R - el.dataset.h / 2}px) rotate(${(i - w.pos) * g.step}rad)`;
    }
  }
  for (const [i, el] of slots) if (!seen.has(i)) { el.remove(); slots.delete(i); }

  const c = n ? mod(Math.round(w.pos), n) : 0;
  $('#count').textContent = n ? `${c + 1} / ${n}` : '';
  $('#dots').style.visibility = n > 1 ? '' : 'hidden';
  const on = n > 1 ? Math.round((c / (n - 1)) * 4) : 2;
  [...$('#dots').children].forEach((d, k) => d.classList.toggle('on', k === on));
  $('#foot').style.visibility = n ? '' : 'hidden';
  const fast = Math.abs(w.vel);
  stage.style.filter = fast > 0.004 ? `blur(${Math.min(1.4, (fast - 0.004) * 90).toFixed(2)}px)` : '';
}

function bounds(p) {
  if (looping()) return p;
  const max = Math.max(0, state.notes.length - 1);
  return clamp(p, 0, max);
}
function rubber(p) {
  if (looping()) return p;
  const max = Math.max(0, state.notes.length - 1);
  if (p < 0) return p * 0.35;
  if (p > max) return max + (p - max) * 0.35;
  return p;
}

function stopAnim() { cancelAnimationFrame(w.raf); w.raf = 0; }
function animateTo(t) {
  w.target = bounds(t);
  if (w.raf) return;
  w.last = performance.now();
  const tick = (now) => {
    const dt = Math.min(32, now - w.last); w.last = now;
    const om = 0.011; // critically damped spring
    const acc = -om * om * (w.pos - w.target) - 2 * om * w.vel;
    w.vel += acc * dt; w.pos += w.vel * dt;
    if (Math.abs(w.pos - w.target) < 0.0005 && Math.abs(w.vel) < 0.00002) {
      w.pos = w.target; w.vel = 0; w.raf = 0; render(); return;
    }
    render();
    w.raf = requestAnimationFrame(tick);
  };
  w.raf = requestAnimationFrame(tick);
}
const nudge = (d) => animateTo(Math.round(w.target ?? w.pos) + d);

// drag / fling / tap
let drag = null;
stage.addEventListener('pointerdown', (e) => {
  if (open || !state.notes.length || drag) return;
  stage.setPointerCapture(e.pointerId);
  stopAnim();
  drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, p0: w.pos, t0: performance.now(), moved: false, hist: [[performance.now(), w.pos]],
    card: e.target.closest('.wc') };
  w.vel = 0;
});
stage.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x0;
  if (Math.abs(dx) + Math.abs(e.clientY - drag.y0) > 6) { drag.moved = true; stage.classList.add('drag'); }
  w.pos = rubber(drag.p0 - dx / g.unit);
  const now = performance.now();
  drag.hist.push([now, w.pos]);
  while (drag.hist.length > 2 && now - drag.hist[0][0] > 90) drag.hist.shift();
  const [t0, p0] = drag.hist[0];
  w.vel = now > t0 ? (w.pos - p0) / (now - t0) : 0;
  render();
});
const dragEnd = (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  stage.classList.remove('drag');
  const d = drag; drag = null;
  if (!d.moved && performance.now() - d.t0 < 500) {
    w.vel = 0;
    if (d.card) return openCard(+d.card.dataset.i);
    return animateTo(Math.round(w.pos));
  }
  if (performance.now() - d.hist.at(-1)[0] > 120) w.vel = 0;
  w.vel = clamp(w.vel, -0.03, 0.03);
  animateTo(Math.round(w.pos + w.vel * 260));
};
stage.addEventListener('pointerup', dragEnd);
stage.addEventListener('pointercancel', dragEnd);

let wheelT = 0;
stage.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (open || !state.notes.length) return;
  stopAnim(); w.vel = 0;
  const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  w.pos = rubber(w.pos + (d * (e.deltaMode === 1 ? 30 : 1)) / g.unit * 0.7);
  render();
  clearTimeout(wheelT);
  wheelT = setTimeout(() => animateTo(Math.round(w.pos)), 140);
}, { passive: false });
$('#prev').onclick = () => nudge(-1);
$('#next').onclick = () => nudge(1);
addEventListener('keydown', (e) => {
  if (!$('#pc').hidden) return;
  if (open) {
    if (e.key === 'Escape') closeOpen();
    if (e.key === 'ArrowLeft') go(-1);
    if (e.key === 'ArrowRight') go(1);
    return;
  }
  if (e.key === 'ArrowLeft') nudge(-1);
  if (e.key === 'ArrowRight') nudge(1);
});
addEventListener('resize', () => { drawSky(); layout(); render(); if (open) fitOpen(); });

// ---------- open card: fly out, flip, blur the board ----------
const veil = $('#veil'), fx = $('#fx'), fxImg = $('#fxImg');
const lbEls = ['#lbClose', '#lbPrev', '#lbNext', '#lbHint'].map($);
let open = null; // { slot, idx, FW, FH, anim }
let z = { s: 1, x: 0, y: 0 };
const P = 'perspective(1600px)';

function fitSize(note) {
  const ratio = note.w && note.h ? note.h / note.w : 1.35;
  const maxW = innerWidth * 0.88, maxH = innerHeight * 0.76;
  let FW = Math.min(maxW, 900), FH = FW * ratio;
  if (FH > maxH) { FH = maxH; FW = FH / ratio; }
  return [FW, FH];
}
function cardPose(slot) {
  // where the wheel card for this slot sits right now, in viewport coords
  const note = state.notes[mod(slot, state.notes.length)];
  const ratio = note.w && note.h ? note.h / note.w : 1.35;
  const h = clamp(g.cw * ratio, g.cw * 0.6, g.ch * 1.25);
  const a = (slot - w.pos) * g.step;
  const r = g.R;
  return { x: g.W / 2 + r * Math.sin(a) - innerWidth / 2, y: g.cy - r * Math.cos(a) - innerHeight / 2, a, s: g.cw / open.FW };
}
const tf = (x, y, a, ry, s) => `translate(-50%,-50%) ${P} translate(${x}px,${y}px) rotate(${a}rad) rotateY(${ry}deg) scale(${s})`;
function applyZ(anim) {
  fx.style.transition = anim ? 'transform .2s' : 'none';
  fx.style.transform = tf(z.x, z.y, 0, 0, z.s);
}
function setNote(idx) {
  const note = state.notes[idx];
  fx.querySelector('.front').style.backgroundImage = `url("${note.thumb || note.url}")`;
  fxImg.src = note.url;
  [open.FW, open.FH] = fitSize(note);
  fitOpen();
}
function fitOpen() {
  Object.assign(fx.style, { width: `${open.FW}px`, height: `${open.FH}px` });
}
function showChrome(on) {
  for (const el of lbEls) { el.hidden = false; el.classList.toggle('on', on); }
  if (!on) setTimeout(() => { if (!open) for (const el of lbEls) el.hidden = true; }, 300);
  if (on) {
    $('#lbPrev').hidden = !looping() && open.slot <= 0;
    $('#lbNext').hidden = !looping() && open.slot >= state.notes.length - 1;
  }
}

function openCard(slot) {
  stopAnim(); w.vel = 0; w.target = null;
  const idx = mod(slot, state.notes.length);
  open = { slot, idx, FW: 0, FH: 0 };
  z = { s: 1, x: 0, y: 0 };
  $('#fxFlight').textContent = state.tab === 'test' ? 'TEST FLIGHT' : `FLIGHT ${state.tab}`;
  fxImg.removeAttribute('src');
  setNote(idx);
  const p = cardPose(slot);
  fx.hidden = false; veil.hidden = false;
  render();
  requestAnimationFrame(() => veil.classList.add('on'));
  const mid = [p.x * 0.4, p.y * 0.4 - 30];
  open.anim = fx.animate([
    { transform: tf(p.x, p.y, p.a, 0, p.s) },
    { transform: tf(mid[0], mid[1], p.a * 0.4, 180, (p.s + 1) / 2 * 0.9), offset: 0.5 },
    { transform: tf(0, 0, 0, 360, 1) },
  ], { duration: 720, easing: 'cubic-bezier(.3,.6,.25,1)' });
  open.anim.onfinish = () => { if (open) { applyZ(); open.anim = null; } };
  applyZ();
  showChrome(true);
}

function closeOpen(instant) {
  if (!open) return;
  const o = open;
  o.anim?.cancel();
  showChrome(false);
  veil.classList.remove('on');
  const finish = () => {
    if (open !== o) return;
    open = null; fx.hidden = true; veil.hidden = true; render();
  };
  if (instant) return finish();
  const p = cardPose(o.slot);
  const mid = [p.x * 0.4, p.y * 0.4 - 30];
  const a = fx.animate([
    { transform: tf(z.x, z.y, 0, 360, z.s) },
    { transform: tf(mid[0], mid[1], p.a * 0.4, 180, (p.s + 1) / 2 * 0.9), offset: 0.5 },
    { transform: tf(p.x, p.y, p.a, 0, p.s) },
  ], { duration: 560, easing: 'cubic-bezier(.4,0,.3,1)', fill: 'forwards' });
  a.onfinish = () => { finish(); a.cancel(); };
}

function go(d) {
  if (!open || open.anim) return;
  const n = state.notes.length;
  const slot = open.slot + d;
  if (!looping() && (slot < 0 || slot >= n)) { z.x = 0; return applyZ(true); }
  const W = innerWidth;
  const out = fx.animate([{ transform: tf(z.x, 0, 0, 0, 1) }, { transform: tf(-d * W, 0, 0, 0, 1) }], { duration: 170, easing: 'ease-in', fill: 'forwards' });
  open.anim = out;
  out.onfinish = () => {
    if (!open) return;
    open.slot = slot; open.idx = mod(slot, n);
    w.pos = slot; render();
    z = { s: 1, x: 0, y: 0 };
    fxImg.removeAttribute('src');
    setNote(open.idx);
    applyZ();
    out.cancel();
    const inn = fx.animate([{ transform: tf(d * W, 0, 0, 0, 1) }, { transform: tf(0, 0, 0, 0, 1) }], { duration: 230, easing: 'ease-out' });
    open.anim = inn;
    inn.onfinish = () => { if (open) open.anim = null; };
    showChrome(true);
  };
}
$('#lbClose').onclick = () => closeOpen();
$('#lbPrev').onclick = () => go(-1);
$('#lbNext').onclick = () => go(1);

veil.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (!open || open.anim) return;
  z.s = clamp(z.s * (e.deltaY < 0 ? 1.15 : 0.87), 1, 5);
  if (z.s === 1) z.x = z.y = 0;
  applyZ();
}, { passive: false });

// pinch zoom, pan, swipe left/right, swipe down to close, double-tap zoom
const ptrs = new Map();
let gs = null, lastTap = 0;
const onImg = (x, y) => { const r = fx.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; };
veil.addEventListener('pointerdown', (e) => {
  if (!open) return;
  veil.setPointerCapture(e.pointerId);
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  gs = { start: [...ptrs.values()].map((p) => ({ ...p })), z0: { ...z }, moved: false, onImg: onImg(e.clientX, e.clientY), axis: null };
});
veil.addEventListener('pointermove', (e) => {
  if (!ptrs.has(e.pointerId) || !gs || !open || open.anim) return;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const now = [...ptrs.values()];
  if (now.length >= 2 && gs.start.length >= 2) {
    const d0 = Math.hypot(gs.start[0].x - gs.start[1].x, gs.start[0].y - gs.start[1].y);
    const d1 = Math.hypot(now[0].x - now[1].x, now[0].y - now[1].y);
    z.s = clamp(gs.z0.s * (d1 / (d0 || 1)), 1, 5);
    gs.moved = true;
  } else if (now.length === 1) {
    const dx = now[0].x - gs.start[0].x, dy = now[0].y - gs.start[0].y;
    if (Math.abs(dx) + Math.abs(dy) > 6) gs.moved = true;
    if (gs.z0.s > 1) { z.x = gs.z0.x + dx; z.y = gs.z0.y + dy; }
    else {
      if (!gs.axis && gs.moved) gs.axis = Math.abs(dy) > Math.abs(dx) && dy > 0 ? 'y' : 'x';
      if (gs.axis === 'y') { z.x = 0; z.y = Math.max(0, dy); veil.style.opacity = String(1 - Math.min(0.6, dy / 500)); }
      else { z.x = dx; z.y = 0; }
    }
  }
  applyZ();
});
const lbEnd = (e) => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.delete(e.pointerId);
  if (!gs || !open) { gs = null; return; }
  if (ptrs.size) { gs = { start: [...ptrs.values()].map((p) => ({ ...p })), z0: { ...z }, moved: true, onImg: true, axis: 'z' }; return; }
  veil.style.opacity = '';
  const g0 = gs; gs = null;
  if (z.s <= 1.02 && g0.z0.s <= 1) {
    if (g0.axis === 'y' && z.y > 90) return closeOpen();
    if (g0.axis === 'x' && z.x > 60) return go(-1);
    if (g0.axis === 'x' && z.x < -60) return go(1);
  }
  if (!g0.moved) {
    const t = Date.now();
    if (g0.onImg && t - lastTap < 300) { z = z.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2.5, x: 0, y: 0 }; applyZ(true); lastTap = 0; return; }
    lastTap = t;
    if (!g0.onImg) return closeOpen();
  }
  if (z.s <= 1.02) z = { s: 1, x: 0, y: 0 };
  applyZ(true);
};
veil.addEventListener('pointerup', lbEnd);
veil.addEventListener('pointercancel', lbEnd);

drawSky();
layout();

// ---------- photo card ----------
$('#pc').onclick = (e) => { if (e.target.id === 'pc') closeCard(); };
function closeCard() { $('#pc').hidden = true; document.body.style.overflow = ''; }

async function openPhotoCard(code) {
  const card = $('#pcCard');
  const pick = '';   // 只顯示最新嗰張（Rayson 7/12：唔要「第幾次」）
  card.innerHTML = `<div class="spinner" style="border-color:#ddd;border-top-color:var(--gold)"></div>`;
  $('#pc').hidden = false;
  document.body.style.overflow = 'hidden';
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
    card.innerHTML = `${pick}<div class="tag">✈ ${flight}${seat}</div><h2>你嘅${info.event === '1213' ? '聖Joy同Join' : '尋星之旅'}相</h2>
      ${info.pass ? `<img class="pass" src="${info.pass}" alt="4R 登機證">` : ''}
      <div class="stack" style="margin-top:16px">
        ${info.pass ? `<button class="btn red" type="button" data-dl="4r">⬇ 儲存 4R 登機證</button>` : ''}
      </div>
      <div class="small">相片保留 60 日（至 ${until}）・記得儲低！</div>
      <button class="close" type="button">睇留言板 ↓</button>`;
    card.querySelectorAll('[data-dl]').forEach((b) => {
      b.onclick = () => save([[info.pass, `${base}-4r.jpg`]]);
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
