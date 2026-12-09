// Shared helpers for the 留言板 Pages Functions.
//
// Bindings (set in Cloudflare Pages → Settings):
//   BUCKET     R2 bucket for notes + booth photos
//   STAFF_PIN  numeric staff password (secret)
//   BOOTH_KEY  key the photo booth app sends when uploading photos (secret)

export const RETAIN_DAYS = 60;
const HOUR = 3600e3;
const HKT = 8 * HOUR;

// Each event runs from 00:00 HKT on its day until 06:00 HKT the next morning,
// so uploads just after midnight still count for that night.
// Anything outside these windows is treated as "test" and hidden from the public.
export const EVENTS = [
  { id: '1213', label: '石硤尾', date: '12月13日', start: hkt(2026, 12, 13, 0), end: hkt(2026, 12, 14, 6) },
  { id: '1224', label: '飛機庫', date: '平安夜', start: hkt(2026, 12, 24, 0), end: hkt(2026, 12, 25, 6) },
];

function hkt(y, m, d, h) {
  return Date.UTC(y, m - 1, d, h) - HKT;
}

export function eventFor(ms) {
  const e = EVENTS.find((e) => ms >= e.start && ms < e.end);
  return e ? e.id : 'test';
}

export function isEvent(id) {
  return id === 'test' || EVENTS.some((e) => e.id === id);
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export function staffOk(request, env) {
  const pin = request.headers.get('x-staff-pin') || '';
  return !!env.STAFF_PIN && /^[0-9]+$/.test(pin) && safeEqual(pin, String(env.STAFF_PIN));
}

export function boothOk(request, env) {
  const key = request.headers.get('x-booth-key') || '';
  return !!env.BOOTH_KEY && safeEqual(key, String(env.BOOTH_KEY));
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export function expired(createdIso, now = Date.now()) {
  const t = Date.parse(createdIso || '');
  return !t || now - t > RETAIN_DAYS * 24 * HOUR;
}

export function randomId(len = 8) {
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => abc[b % abc.length]).join('');
}

// Newest-first ordering: R2 lists keys ascending, so store an inverted timestamp.
export function invTs(ms) {
  return String(9999999999999 - ms).padStart(13, '0');
}

export const CODE_RE = /^[A-Za-z0-9_-]{6,40}$/;

// Photo tags (R2 customMetadata.tag on photos/<code>/*.jpg). Keys stay ASCII.
export const TAGS = { cg: '慈光' };

// Change a photo's tag ('' clears it). R2 can't edit metadata in place, so re-put each file.
export async function setPhotoTag(env, code, tag) {
  const res = await env.BUCKET.list({ prefix: `photos/${code}/` });
  let n = 0;
  for (const o of res.objects) {
    const obj = await env.BUCKET.get(o.key);
    if (!obj) continue;
    await env.BUCKET.put(o.key, obj.body, {
      httpMetadata: obj.httpMetadata,
      customMetadata: { ...obj.customMetadata, tag },
    });
    n++;
  }
  return n;
}
