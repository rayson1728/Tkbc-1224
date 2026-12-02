// Shared bits: plane-window sky animation, toast, staff PIN storage.

export function mountWindow(el) {
  el.innerHTML = `<div class="sky"><canvas></canvas><div class="glow"></div><div class="ray-v"></div><div class="ray-h"></div><div class="core"></div><div class="cloud"></div><div class="shade"></div></div>`;
  const c = el.querySelector('canvas');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = (c.width = 168 * dpr);
  const H = (c.height = 238 * dpr);
  const ctx = c.getContext('2d');
  const stars = Array.from({ length: 50 }, () => ({ x: Math.random() * W, y: Math.random() * H * 0.8, r: (Math.random() * 1.1 + 0.4) * dpr, a: Math.random() }));
  const snow = Array.from({ length: 26 }, () => ({ x: Math.random() * W, y: Math.random() * H, r: (Math.random() * 1.8 + 0.8) * dpr, v: (Math.random() * 0.4 + 0.25) * dpr, d: Math.random() * 6 }));
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let t = 0;
  function frame() {
    t += 1;
    ctx.clearRect(0, 0, W, H);
    for (const s of stars) {
      ctx.globalAlpha = 0.45 + 0.4 * Math.abs(Math.sin(t / 60 + s.a * 6));
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 0.85;
    for (const f of snow) {
      if (!reduce) { f.y += f.v; f.x += Math.sin((t + f.d * 50) / 40) * 0.25 * dpr; }
      if (f.y > H) { f.y = -4; f.x = Math.random() * W; }
      ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (!reduce) requestAnimationFrame(frame);
  }
  frame();
}

let toastTimer;
export function toast(msg, ms = 2600) {
  let el = document.querySelector('.toast');
  if (!el) { el = document.createElement('div'); el.className = 'toast'; document.body.append(el); }
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), ms);
}

const PIN_KEY = 'board.staffPin';
export const pinStore = {
  get() { try { return localStorage.getItem(PIN_KEY) || ''; } catch { return ''; } },
  set(v) { try { localStorage.setItem(PIN_KEY, v); } catch {} },
  clear() { try { localStorage.removeItem(PIN_KEY); } catch {} },
};

export async function checkPin(pin) {
  const r = await fetch('/api/auth', { method: 'POST', headers: { 'x-staff-pin': pin } });
  return r.ok;
}

export function eventName(id) {
  return { '1213': 'FLIGHT 1213・12月13日', '1224': 'FLIGHT 1224・平安夜', test: '測試' }[id] || id;
}
