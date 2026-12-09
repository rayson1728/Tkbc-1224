// 相片後台 — 睇晒 photobooth 上載嘅相，按場 / 慈光 tag 篩選，一次過下載 zip。
import { pinStore, checkPin, toast, eventName } from './common.js';
import { makeZip } from './zip.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const img = (code) => `/img/photos/${code}/4r.jpg`;
const when = (iso) => new Date(iso).toLocaleString('zh-HK', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Hong_Kong' });

let pin = pinStore.get();
const filter = { ev: '', tag: '' };
let photos = [];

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

async function load() {
  $('#count').textContent = '載入緊…';
  const q = new URLSearchParams();
  if (filter.ev) q.set('event', filter.ev);
  if (filter.tag) q.set('tag', filter.tag);
  try {
    photos = (await api('/api/photos?' + q)).photos;
    render();
  } catch (e) {
    if (e.message !== 'pin') $('#count').textContent = '連唔到伺服器，撳更新再試';
  }
}

function render() {
  const cg = photos.filter((p) => p.tag === 'cg').length;
  $('#count').textContent = `${photos.length} 張${filter.tag ? '' : `（慈光 ${cg} 張）`}`;
  $('#zip').disabled = !photos.length;
  $('#grid').innerHTML = photos.length ? photos.map((p) => `
    <div class="ph ${p.tag === 'cg' ? 'cg' : ''}">
      ${p.tag === 'cg' ? '<span class="badge">慈光</span>' : ''}
      <img loading="lazy" src="${img(p.code)}" data-code="${esc(p.code)}" alt="">
      <div class="seat">${esc(p.seat || '—')}<span class="nm">${esc(p.name)}</span></div>
      <div class="sub">${esc(eventName(p.event))}・${when(p.created)}</div>
      <button class="tg ${p.tag === 'cg' ? 'on' : ''}" data-tag-code="${esc(p.code)}">${p.tag === 'cg' ? '拎走慈光' : '+ 加慈光'}</button>
    </div>`).join('') : '<div class="empty">冇相</div>';
}

$('#grid').addEventListener('click', async (e) => {
  const im = e.target.closest('img[data-code]');
  if (im) { $('#viewer img').src = im.src; $('#viewer').hidden = false; return; }
  const b = e.target.closest('[data-tag-code]');
  if (!b) return;
  const p = photos.find((x) => x.code === b.dataset.tagCode);
  if (!p) return;
  const tag = p.tag === 'cg' ? '' : 'cg';
  b.disabled = true;
  try {
    await api('/api/photos', { code: p.code, tag });
    p.tag = tag;
    if (filter.tag && tag !== filter.tag) photos = photos.filter((x) => x !== p);
    render();
  } catch (err) { if (err.message !== 'pin') toast('改唔到，再試一次'); b.disabled = false; }
});
$('#viewer').addEventListener('click', () => ($('#viewer').hidden = true));

for (const bar of document.querySelectorAll('#evBar')) {
  bar.addEventListener('click', (e) => {
    const c = e.target.closest('.chip');
    if (!c) return;
    const key = 'ev' in c.dataset ? 'ev' : 'tag';
    filter[key] = c.dataset[key];
    bar.querySelectorAll(`[data-${key}]`).forEach((x) => x.classList.toggle('on', x === c));
    load();
  });
}
$('#refresh').addEventListener('click', load);

const safe = (s) => String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 30);
$('#zip').addEventListener('click', async () => {
  const list = photos.slice();
  if (!list.length) return;
  const btn = $('#zip');
  btn.disabled = true;
  try {
    const files = [];
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      btn.textContent = `下載緊 ${i + 1} / ${list.length}…`;
      const r = await fetch(img(p.code));
      if (!r.ok) continue;
      const name = [p.event, p.seat, safe(p.name), p.tag === 'cg' ? '慈光' : '', p.code].filter(Boolean).join('_') + '.jpg';
      files.push({ name, data: new Uint8Array(await r.arrayBuffer()) });
    }
    btn.textContent = '砌緊 zip…';
    const blob = makeZip(files);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `相片${filter.ev ? '_' + filter.ev : ''}${filter.tag === 'cg' ? '_慈光' : ''}.zip`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
    toast(`已下載 ${files.length} 張`);
  } catch (e) {
    console.error(e);
    toast('下載唔到，檢查吓網絡再試');
  } finally {
    btn.disabled = false;
    btn.textContent = '⬇ 下載呢度全部';
  }
});

// ---------- login ----------
function logout() { pinStore.clear(); pin = ''; $('#app').hidden = true; $('#login').hidden = false; }
$('#logout').addEventListener('click', logout);
$('#pin').addEventListener('input', (e) => (e.target.value = e.target.value.replace(/\D/g, '')));
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = $('#pin').value;
  if (!v) return;
  if (!(await checkPin(v).catch(() => false))) { $('#pinErr').textContent = '密碼唔啱，再試一次'; return; }
  pin = v; pinStore.set(v);
  enter();
});
function enter() { $('#login').hidden = true; $('#app').hidden = false; load(); }

(async () => {
  if (pin && (await checkPin(pin).catch(() => false))) enter();
  else $('#login').hidden = false;
})();
