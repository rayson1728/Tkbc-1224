import { mountWindow, toast, pinStore, checkPin, eventName } from './common.js';
import { loadImage, detectCorners, defaultCorners, warp, enhance, rotate90, drawMasks } from './imgproc.js';

const $ = (s) => document.querySelector(s);
const screens = ['login', 'shoot', 'review', 'corners', 'mask', 'done'];
function show(name) {
  for (const s of screens) $('#' + s).hidden = s !== name;
  window.scrollTo(0, 0);
  if (name === 'corners') requestAnimationFrame(layoutCorners);
  if (name === 'mask') requestAnimationFrame(drawMaskView);
}
function busy(msg) { $('#busy').hidden = !msg; if (msg) $('#busyMsg').textContent = msg; }

const state = { src: null, auto: null, corners: null, result: null, masks: [], last: null };

// ---------- A1 login ----------
mountWindow($('#win'));
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pin = $('#pin').value.replace(/\D/g, '');
  $('#pinErr').textContent = '';
  if (!pin) return;
  busy('核對緊…');
  const ok = await checkPin(pin).catch(() => false);
  busy();
  if (!ok) { $('#pinErr').textContent = '密碼唔啱，再試一次'; $('#pin').select(); return; }
  pinStore.set(pin);
  enterShoot();
});
$('#pin').addEventListener('input', (e) => (e.target.value = e.target.value.replace(/\D/g, '')));
$('#logout').addEventListener('click', () => { pinStore.clear(); $('#pin').value = ''; show('login'); });

async function enterShoot() {
  show('shoot');
  try {
    const { events, now } = await (await fetch('/api/auth')).json();
    const ev = events.find((e) => now >= e.start && now < e.end);
    $('#evNow').innerHTML = ev
      ? `<span class="evbadge">✈ 而家上載去 ${eventName(ev.id)}</span>`
      : `<span class="evbadge test">測試模式・公眾睇唔到</span>`;
  } catch {}
}

// ---------- A2 shoot ----------
for (const id of ['#camIn', '#albumIn']) {
  $(id).addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    busy('自動執緊張紙…');
    try {
      await new Promise((r) => setTimeout(r, 30));
      // 相片時間：相機即影 = 而家；相簿揀 = 影嗰陣。伺服器用嚟分場（隔日先上載都入返啱嗰場）
      state.takenAt = file.lastModified || Date.now();
      state.src = await loadImage(file);
      const det = detectCorners(state.src);
      state.auto = det.corners;
      state.corners = det.corners.map((p) => ({ ...p }));
      $('#detWarn').hidden = det.ok;
      drawThumb();
      process();
      show('review');
    } catch (err) {
      console.error(err);
      toast('開唔到張相，再試一次');
    } finally { busy(); }
  });
}

function drawThumb() {
  const t = $('#origThumb');
  t.width = 140; t.height = 112;
  const ctx = t.getContext('2d');
  const s = Math.max(t.width / state.src.width, t.height / state.src.height);
  const w = state.src.width * s, h = state.src.height * s;
  ctx.drawImage(state.src, (t.width - w) / 2, (t.height - h) / 2, w, h);
}

function process() {
  state.result = enhance(warp(state.src, state.corners));
  state.masks = [];
  showResult();
}
function showResult() {
  const c = $('#result');
  c.width = state.result.width; c.height = state.result.height;
  c.getContext('2d').drawImage(state.result, 0, 0);
}

// ---------- A3 review ----------
$('#rot').addEventListener('click', () => { state.result = rotate90(state.result); state.masks = []; showResult(); });
$('#toCorners').addEventListener('click', () => show('corners'));
$('#toMask').addEventListener('click', () => show('mask'));
$('#retake').addEventListener('click', () => show('shoot'));

// ---------- A4 corners ----------
const stage = $('#cStage');
const handles = [...document.querySelectorAll('.handle')];
let view = { s: 1, ox: 0, oy: 0 };

function layoutCorners() {
  const src = state.src;
  if (!src) return;
  const W = stage.clientWidth, H = stage.clientHeight;
  const s = Math.min(W / src.width, H / src.height);
  view = { s, ox: (W - src.width * s) / 2, oy: (H - src.height * s) / 2 };
  const c = $('#cCanvas');
  const dpr = Math.min(2, devicePixelRatio || 1);
  c.width = Math.round(src.width * s * dpr); c.height = Math.round(src.height * s * dpr);
  c.style.width = src.width * s + 'px'; c.style.height = src.height * s + 'px';
  c.style.left = view.ox + 'px'; c.style.top = view.oy + 'px';
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  placeHandles();
}
function toScreen(p) { return { x: view.ox + p.x * view.s, y: view.oy + p.y * view.s }; }
function placeHandles() {
  const pts = state.corners.map(toScreen);
  handles.forEach((h, i) => { h.style.left = pts[i].x + 'px'; h.style.top = pts[i].y + 'px'; });
  $('#cPoly').setAttribute('points', pts.map((p) => `${p.x},${p.y}`).join(' '));
}
function drawLoupe(i) {
  const L = $('#loupe');
  const p = state.corners[i], sp = toScreen(p);
  const ctx = L.getContext('2d');
  const zoom = 3 * view.s; // screen px per source px in the loupe (canvas is 2x)
  const half = L.width / 2 / (zoom * 2);
  ctx.fillStyle = '#222'; ctx.fillRect(0, 0, L.width, L.height);
  ctx.drawImage(state.src, p.x - half, p.y - half, half * 2, half * 2, 0, 0, L.width, L.height);
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(L.width / 2, 0); ctx.lineTo(L.width / 2, L.height); ctx.moveTo(0, L.height / 2); ctx.lineTo(L.width, L.height / 2); ctx.stroke();
  const above = sp.y > 140;
  L.style.left = Math.min(stage.clientWidth - 110, Math.max(0, sp.x - 55)) + 'px';
  L.style.top = (above ? sp.y - 150 : sp.y + 40) + 'px';
}
handles.forEach((h) => {
  h.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    h.setPointerCapture(e.pointerId);
    h.classList.add('active');
    const i = +h.dataset.i;
    const rect = stage.getBoundingClientRect();
    const move = (ev) => {
      const x = (ev.clientX - rect.left - view.ox) / view.s;
      const y = (ev.clientY - rect.top - view.oy) / view.s;
      state.corners[i] = { x: Math.max(0, Math.min(state.src.width, x)), y: Math.max(0, Math.min(state.src.height, y)) };
      placeHandles(); drawLoupe(i);
    };
    $('#loupe').hidden = false; drawLoupe(i);
    const up = () => {
      h.classList.remove('active'); $('#loupe').hidden = true;
      h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up);
    };
    h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
  });
});
$('#cReset').addEventListener('click', () => {
  state.corners = ($('#detWarn').hidden ? state.auto : defaultCorners(state.src)).map((p) => ({ ...p }));
  placeHandles();
});
$('#cDone').addEventListener('click', async () => {
  busy('拉平緊…');
  await new Promise((r) => setTimeout(r, 30));
  process();
  $('#detWarn').hidden = true;
  busy();
  show('review');
});
addEventListener('resize', () => { if (!$('#corners').hidden) layoutCorners(); });

// ---------- A5 mask ----------
const mc = $('#mCanvas');
let drag = null;
function drawMaskView() {
  const r = state.result;
  if (!r) return;
  mc.width = r.width; mc.height = r.height;
  const ctx = mc.getContext('2d');
  ctx.drawImage(r, 0, 0);
  drawMasks(ctx, state.masks);
  if (drag?.rect) {
    ctx.strokeStyle = '#c8243a'; ctx.lineWidth = Math.max(3, r.width / 250); ctx.setLineDash([12, 8]);
    const m = norm(drag.rect);
    ctx.strokeRect(m.x, m.y, m.w, m.h); ctx.setLineDash([]);
  }
}
function toImg(e) {
  const b = mc.getBoundingClientRect();
  return { x: ((e.clientX - b.left) / b.width) * mc.width, y: ((e.clientY - b.top) / b.height) * mc.height };
}
function norm(r) { return { x: Math.min(r.x0, r.x1), y: Math.min(r.y0, r.y1), w: Math.abs(r.x1 - r.x0), h: Math.abs(r.y1 - r.y0) }; }
mc.addEventListener('pointerdown', (e) => {
  mc.setPointerCapture(e.pointerId);
  const p = toImg(e);
  drag = { start: p, rect: { x0: p.x, y0: p.y, x1: p.x, y1: p.y } };
});
mc.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const p = toImg(e);
  drag.rect.x1 = p.x; drag.rect.y1 = p.y;
  drawMaskView();
});
const endDrag = () => {
  if (!drag) return;
  const m = norm(drag.rect);
  const minSide = mc.width / 40;
  if (m.w < minSide && m.h < minSide) {
    // a tap: remove the mask under the finger
    const p = drag.start;
    const i = state.masks.findLastIndex((k) => p.x >= k.x && p.x <= k.x + k.w && p.y >= k.y && p.y <= k.y + k.h);
    if (i >= 0) state.masks.splice(i, 1);
  } else {
    state.masks.push(m);
  }
  drag = null;
  drawMaskView();
};
mc.addEventListener('pointerup', endDrag);
mc.addEventListener('pointercancel', endDrag);
$('#mClear').addEventListener('click', () => { state.masks = []; drawMaskView(); });
$('#mBack').addEventListener('click', () => show('review'));

$('#upload').addEventListener('click', async () => {
  const out = document.createElement('canvas');
  out.width = state.result.width; out.height = state.result.height;
  const ctx = out.getContext('2d');
  ctx.drawImage(state.result, 0, 0);
  drawMasks(ctx, state.masks);
  busy('上載緊…');
  try {
    const blob = await new Promise((r) => out.toBlob(r, 'image/jpeg', 0.86));
    // small preview for the corkboard (long side 600px)
    const ts = Math.min(1, 600 / Math.max(out.width, out.height));
    const tc = document.createElement('canvas');
    tc.width = Math.round(out.width * ts); tc.height = Math.round(out.height * ts);
    tc.getContext('2d').drawImage(out, 0, 0, tc.width, tc.height);
    const thumb = await new Promise((r) => tc.toBlob(r, 'image/jpeg', 0.8));
    const fd = new FormData();
    fd.append('full', blob, 'note.jpg');
    fd.append('thumb', thumb, 'thumb.jpg');
    fd.append('w', out.width);
    fd.append('h', out.height);
    if (state.takenAt) fd.append('takenAt', String(state.takenAt));
    const res = await fetch('/api/notes', { method: 'POST', headers: { 'x-staff-pin': pinStore.get() }, body: fd });
    if (res.status === 401) { pinStore.clear(); busy(); toast('密碼已更改，請重新登入'); show('login'); return; }
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    state.last = data;
    $('#doneThumb').src = URL.createObjectURL(blob);
    $('#doneInfo').textContent = data.event === 'test'
      ? `測試模式（公眾睇唔到）・第 ${data.count} 張`
      : `${eventName(data.event)}場・第 ${data.count} 張`;
    setupUndo();
    show('done');
  } catch (err) {
    console.error(err);
    toast('上載唔到，檢查吓網絡再試');
  } finally { busy(); }
});

// ---------- A6 done ----------
let undoTimer;
function setupUndo() {
  const btn = $('#undo');
  clearInterval(undoTimer);
  const until = Date.parse(state.last.undoUntil);
  const t = new Date(until).toLocaleTimeString('zh-HK', { hour: '2-digit', minute: '2-digit', hour12: false });
  btn.textContent = `撳錯？收返呢張（${t} 前）`;
  btn.hidden = false;
  undoTimer = setInterval(() => { if (Date.now() > until) { btn.hidden = true; clearInterval(undoTimer); } }, 5000);
}
$('#undo').addEventListener('click', async () => {
  if (!confirm('確定收返呢張留言？')) return;
  busy('收緊…');
  const res = await fetch(`/api/notes?id=${encodeURIComponent(state.last.id)}`, { method: 'DELETE', headers: { 'x-staff-pin': pinStore.get() } }).catch(() => null);
  busy();
  if (res?.ok) { toast('已經收返'); $('#undo').hidden = true; show('shoot'); }
  else toast(res?.status === 403 ? '超過 10 分鐘，收唔到喇' : '收唔到，再試一次');
});
$('#next').addEventListener('click', () => { state.src = null; state.result = null; show('shoot'); });

// ---------- start ----------
(async () => {
  const pin = pinStore.get();
  if (pin && (await checkPin(pin).catch(() => false))) enterShoot();
  else show('login');
})();
