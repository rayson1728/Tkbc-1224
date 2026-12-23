import { toast, pinStore, checkPin } from './common.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const state = { events: [], now: Date.now(), tab: null, notes: [], done: false, testPin: '', manage: false };

// ---------- 舊相片 QR (?p=code) ----------
// 攞相頁已經搬咗去 photobooth 網站，舊連結自動轉過去
const PHOTOBOOTH = 'https://24-12-photobooth.rsc-rayson.workers.dev';
const incoming = params.get('p');
if (incoming && /^[A-Za-z0-9_-]{6,40}$/.test(incoming)) location.replace(`${PHOTOBOOTH}/get?p=${encodeURIComponent(incoming)}`);

// ---------- tabs ----------
async function init() {
  try {
    const r = await (await fetch('/api/auth')).json();
    state.events = r.events; state.now = r.now;
  } catch { state.events = [{ id: '1213', label: '石硤尾', title: '聖Joy同Join', date: '12月13日', start: 0 }, { id: '1224', label: '飛機庫', title: '尋星之旅', date: '平安夜', start: 0 }]; }

  // ?test=1 = 睇測試資料；?manage=1 = 同工模式（打開留言可以刪除）。兩樣都要同工密碼
  const wantManage = params.get('manage') === '1';
  if (params.get('test') === '1' || wantManage) {
    let pin = pinStore.get();
    if (!pin || !(await checkPin(pin).catch(() => false))) pin = (prompt('同工密碼') || '').replace(/\D/g, '');
    if (pin && (await checkPin(pin).catch(() => false))) { pinStore.set(pin); state.testPin = pin; state.manage = wantManage; }
    else toast('密碼唔啱，睇唔到測試資料');
  }

  // 18/12 Rayson：13/12 同 24/12 合併做一個板，唔再分分頁（舊 ?f=1213 / ?f=1224 QR 都開全部）
  let tab = 'all';
  if (state.testPin && !state.manage) tab = 'test';
  renderTabs();

  selectTab(tab);
}

function renderTabs() {
  // 公眾只有一個板，唔顯示分頁；同工測試模式先有「全部 / 測試」
  if (!state.testPin) { $('#tabs').hidden = true; return; }
  const tabs = [{ id: 'all', text: '全部留言' }, { id: 'test', text: '測試' }];
  $('#tabs').innerHTML = tabs.map((t) => `<button role="tab" data-id="${t.id}" class="${t.id === 'test' ? 'test' : ''}" type="button">${t.text}</button>`).join('');
  $('#tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) selectTab(b.dataset.id); };
}

function selectTab(id) {
  if (open) closeOpen(true);
  state.tab = id;
  for (const b of $('#tabs').children) b.setAttribute('aria-selected', String(b.dataset.id === id));
  $('#testbar').hidden = id !== 'test' && !state.manage;
  $('#testbar').classList.toggle('manage', state.manage);
  $('#testbar span').textContent = state.manage ? '同工模式：撳開留言就可以刪除' : '測試資料只有同工睇到';
  $('#clearTest').hidden = id !== 'test';
  state.notes = []; state.done = false;
  w.pos = 0; w.vel = 0; w.target = null; stopAnim();
  for (const el of slots.values()) el.remove();
  slots.clear();
  $('#empty').hidden = true;
  layout();
  loadAll(id);
}

// ---------- data: load every page so the wheel can loop ----------
// 'all' = 兩場（1213 + 1224）一齊載入，按上載時間由新到舊排
const noteTs = (n) => n.id.slice(n.id.indexOf('/') + 1); // inverted timestamp，細 = 新
async function loadAll(tab) {
  const events = tab === 'all' ? state.events.map((e) => e.id) : [tab];
  try {
    for (const event of events) {
      let cursor = null;
      do {
        const q = new URLSearchParams({ event });
        if (cursor) q.set('cursor', cursor);
        const res = await fetch('/api/notes?' + q, { headers: state.testPin ? { 'x-staff-pin': state.testPin } : {} });
        if (!res.ok) throw new Error(res.status);
        const data = await res.json();
        if (tab !== state.tab) return;
        const openId = open && state.notes[open.idx]?.id;
        state.notes.push(...data.notes);
        if (events.length > 1) state.notes.sort((a, b) => (noteTs(a) < noteTs(b) ? -1 : noteTs(a) > noteTs(b) ? 1 : 0));
        if (openId) {
          // 載入途中已經打開咗一張：排序後位置會變，跟返同一張
          const d = state.notes.findIndex((n) => n.id === openId) - open.idx;
          open.idx += d; open.slot += d; w.pos += d;
          showChrome(true); // 前面可能多咗留言，上一張／下一張要重新計
        }
        layout();
        cursor = data.cursor;
        render();
      } while (cursor);
    }
  } catch {
    if (tab === state.tab) toast('載入唔到，請檢查網絡');
  }
  if (tab === state.tab) { state.done = true; render(); if (!state.notes.length) showEmpty(); }
}

function showEmpty() {
  const el = $('#empty');
  el.innerHTML = state.tab === 'test' ? '冇測試資料' : '<b>仲未有留言</b>第一張就快貼上嚟';
  el.style.top = `${g.top + 30}px`;
  el.hidden = false;
}

const noteEvent = (n) => (n?.id || '').split('/')[0];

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
  // 留言紙而家係 A5 打橫：大部分係橫紙就用闊啲嘅卡，鄰卡重疊多啲
  const notes = state.notes;
  const land = notes.length ? notes.filter((n) => n.w && n.h && n.w > n.h).length >= notes.length / 2 : true;
  let cw, ch, unit;
  if (land) {
    // 橫紙：高 ≈ 0.71 闊；側邊卡會跌低啲，所以留少少位
    cw = clamp(Math.min(W * 0.86, (avail * 0.86) / 0.78, 640), 160, 640);
    ch = cw * 0.72;
    unit = cw * 0.74; // 每張卡之間嘅距離 < 卡闊 → 鄰卡疊埋約 1/4
  } else {
    // tallest card is ch * 1.25; keep it inside the space between header and footer
    cw = clamp(Math.min(W * 0.46, H * 0.3, (avail * 0.9) / (1.35 * 1.25)), 120, 290);
    ch = cw * 1.35;
    unit = cw * 1.08; // px of travel per card
  }
  const R = Math.max(cw * 3.4, W * 1.05);
  const step = unit / R; // radians per card
  // centre the wheel band (tallest card plus the side cards' drop) between header and footer
  // every card's vertical middle sits on one circle (radius R); centre that line in the free space
  const mid = headB + Math.max(ch * 0.63 + 8, avail / 2 - R * (1 - Math.cos(step)) * 0.25);
  const top = mid - ch / 2;
  const cy = mid + R;
  const amax = Math.asin(Math.min(1, (W / 2 + cw) / R));
  g = { W, H, cw, ch, R, unit, step, top, cy, land, K: Math.ceil(amax / step) + 1 };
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
      const note = state.notes[mod(i, n)];
      let el = slots.get(i);
      // 後載入嘅留言會重新排序，同一格可能換咗另一張，張卡要重新整
      if (el && el.dataset.id !== note.id) { el.remove(); slots.delete(i); el = null; }
      if (!el) {
        el = document.createElement('div');
        el.className = 'wc';
        el.dataset.i = i;
        el.dataset.id = note.id;
        el.innerHTML = `<img src="${note.thumb || note.url}" alt="留言紙" draggable="false">`;
        sizeCard(el);
        stage.append(el);
        slots.set(i, el);
      }
      el.classList.toggle('gone', !!open && mod(i, n) === open.idx);
      el.style.transform = `translateY(${g.cy - g.R - el.dataset.h / 2}px) rotate(${(i - w.pos) * g.step}rad)`;
      el.style.zIndex = String(100 - Math.round(Math.abs(i - w.pos) * 10)); // 中間嗰張喺最面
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
  // 背面跟返張留言屬於邊場
  const ev = noteEvent(note);
  $('#fxFlight').textContent = ev === 'test' ? 'TEST FLIGHT' : `FLIGHT ${ev}`;
  $('#fxTitle').textContent = ev === '1213' ? '聖Joy同Join' : '尋星之旅';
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
  $('#lbDel').hidden = !(on && state.manage);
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
// 同工模式：刪除打開緊嗰張留言（冇得返轉頭）
$('#lbDel').onclick = async () => {
  if (!open || open.anim || !state.manage) return;
  const note = state.notes[open.idx];
  if (!note || !confirm('刪除呢張留言？公眾會即刻睇唔到，冇得返轉頭。')) return;
  const r = await fetch(`/api/notes?id=${encodeURIComponent(note.id)}`, { method: 'DELETE', headers: { 'x-staff-pin': state.testPin } }).catch(() => null);
  if (!r?.ok) return toast(r?.status === 401 ? '密碼已更改，請重新開' : '刪唔到，再試一次');
  toast('已刪除');
  closeOpen(true);
  selectTab(state.tab);
};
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

init();
