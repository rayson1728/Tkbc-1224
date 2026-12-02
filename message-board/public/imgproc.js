// Paper-note image processing that runs on the staff phone:
// load → find paper corners → perspective flatten → even out brightness.

const MAX_SRC = 2400; // long side kept from the camera photo
const MAX_OUT = 1600; // long side of the uploaded note

export async function loadImage(file) {
  // createImageBitmap respects EXIF orientation in current Safari/Chrome.
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    bmp = await new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = rej;
      img.src = URL.createObjectURL(file);
    });
  }
  const w = bmp.width, h = bmp.height;
  const s = Math.min(1, MAX_SRC / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * s);
  c.height = Math.round(h * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

// Returns [tl, tr, br, bl] as {x,y} in canvas pixels, and whether detection looked reliable.
export function detectCorners(src) {
  const s = Math.min(1, 360 / Math.max(src.width, src.height));
  const w = Math.max(1, Math.round(src.width * s));
  const h = Math.max(1, Math.round(src.height * s));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(src, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const n = w * h;
  const gray = new Uint8Array(n);
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const g = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8;
    gray[i] = g; hist[g]++;
  }
  const t = otsu(hist, n);

  // Largest bright connected blob = the paper (works best on a darker table).
  const label = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  let best = { size: 0, id: -1 };
  let id = 0;
  for (let i = 0; i < n; i++) {
    if (label[i] !== -1 || gray[i] <= t) continue;
    let sp = 0, size = 0;
    stack[sp++] = i; label[i] = id;
    while (sp) {
      const p = stack[--sp]; size++;
      const x = p % w, y = (p / w) | 0;
      if (x > 0 && label[p - 1] === -1 && gray[p - 1] > t) { label[p - 1] = id; stack[sp++] = p - 1; }
      if (x < w - 1 && label[p + 1] === -1 && gray[p + 1] > t) { label[p + 1] = id; stack[sp++] = p + 1; }
      if (y > 0 && label[p - w] === -1 && gray[p - w] > t) { label[p - w] = id; stack[sp++] = p - w; }
      if (y < h - 1 && label[p + w] === -1 && gray[p + w] > t) { label[p + w] = id; stack[sp++] = p + w; }
    }
    if (size > best.size) best = { size, id };
    id++;
  }

  const frac = best.size / n;
  if (best.id < 0 || frac < 0.08) return { corners: defaultCorners(src), ok: false };

  let tl, tr, br, bl;
  let mnS = Infinity, mxS = -Infinity, mnD = Infinity, mxD = -Infinity;
  for (let i = 0; i < n; i++) {
    if (label[i] !== best.id) continue;
    const x = i % w, y = (i / w) | 0;
    const sum = x + y, dif = x - y;
    if (sum < mnS) { mnS = sum; tl = { x, y }; }
    if (sum > mxS) { mxS = sum; br = { x, y }; }
    if (dif > mxD) { mxD = dif; tr = { x, y }; }
    if (dif < mnD) { mnD = dif; bl = { x, y }; }
  }
  const k = 1 / s;
  const corners = [tl, tr, br, bl].map((p) => ({ x: (p.x + 0.5) * k, y: (p.y + 0.5) * k }));
  const area = polyArea(corners) / (src.width * src.height);
  return { corners, ok: area > 0.08 && frac < 0.97 };
}

export function defaultCorners(src) {
  const mx = src.width * 0.08, my = src.height * 0.08;
  return [
    { x: mx, y: my }, { x: src.width - mx, y: my },
    { x: src.width - mx, y: src.height - my }, { x: mx, y: src.height - my },
  ];
}

function otsu(hist, total) {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, t = 127;
  for (let i = 0; i < 256; i++) {
    wB += hist[i]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const v = wB * wF * (mB - mF) ** 2;
    if (v > best) { best = v; t = i; }
  }
  return t;
}

function polyArea(p) {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const j = (i + 1) % p.length;
    a += p[i].x * p[j].y - p[j].x * p[i].y;
  }
  return Math.abs(a) / 2;
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Perspective-flatten the quad [tl,tr,br,bl] of src into a straight rectangle.
export function warp(src, q) {
  let W = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2;
  let H = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2;
  const s = Math.min(1, MAX_OUT / Math.max(W, H));
  W = Math.max(8, Math.round(W * s));
  H = Math.max(8, Math.round(H * s));

  const M = homography([{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }], q);
  const sctx = src.getContext('2d', { willReadFrequently: true });
  const sd = sctx.getImageData(0, 0, src.width, src.height).data;
  const sw = src.width, sh = src.height;
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const octx = out.getContext('2d');
  const img = octx.createImageData(W, H);
  const od = img.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const X = x + 0.5, Y = y + 0.5;
      const den = M[6] * X + M[7] * Y + 1;
      let u = (M[0] * X + M[1] * Y + M[2]) / den - 0.5;
      let v = (M[3] * X + M[4] * Y + M[5]) / den - 0.5;
      u = Math.min(sw - 1.001, Math.max(0, u));
      v = Math.min(sh - 1.001, Math.max(0, v));
      const x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
      const o = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) {
        const a = sd[i00 + c] + (sd[i10 + c] - sd[i00 + c]) * fx;
        const b = sd[i01 + c] + (sd[i11 + c] - sd[i01 + c]) * fx;
        od[o + c] = a + (b - a) * fy;
      }
      od[o + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

// 3x3 homography (8 params) mapping points a[i] → b[i].
function homography(a, b) {
  const A = [], B = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = a[i], { x: X, y: Y } = b[i];
    A.push([x, y, 1, 0, 0, 0, -x * X, -y * X]); B.push(X);
    A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]); B.push(Y);
  }
  return solve(A, B);
}

function solve(A, B) {
  const n = B.length;
  for (let i = 0; i < n; i++) A[i] = [...A[i], B[i]];
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    const pv = A[c][c] || 1e-12;
    for (let k = c; k <= n; k++) A[c][k] /= pv;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = A[r][c];
      if (f) for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k];
    }
  }
  return A.map((row) => row[n]);
}

// Even out brightness: stretch so the ink is dark and the paper is bright,
// keeping the paper's own colour (no white-balance, so coloured paper stays coloured).
export function enhance(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const n = d.length / 4;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) hist[(d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8]++;
  const pct = (p) => { let acc = 0; for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= n * p) return i; } return 255; };
  const lo = pct(0.005);
  const hi = Math.max(lo + 40, pct(0.9));
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    const v = Math.min(1, Math.max(0, (i - lo) / (hi - lo)));
    lut[i] = Math.round(255 * Math.pow(v, 0.92) * 0.97 + 4);
  }
  for (let i = 0; i < d.length; i += 4) { d[i] = lut[d[i]]; d[i + 1] = lut[d[i + 1]]; d[i + 2] = lut[d[i + 2]]; }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function rotate90(src) {
  const c = document.createElement('canvas');
  c.width = src.height; c.height = src.width;
  const ctx = c.getContext('2d');
  ctx.translate(c.width, 0);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(src, 0, 0);
  return c;
}

export function drawMasks(ctx, masks, scale = 1) {
  for (const m of masks) {
    const x = m.x * scale, y = m.y * scale, w = m.w * scale, h = m.h * scale;
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.fillStyle = '#3a3a3a'; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#555'; ctx.lineWidth = Math.max(3, 6 * scale);
    for (let k = -h; k < w; k += Math.max(8, 16 * scale)) { ctx.beginPath(); ctx.moveTo(x + k, y + h); ctx.lineTo(x + k + h, y); ctx.stroke(); }
    ctx.restore();
  }
}
