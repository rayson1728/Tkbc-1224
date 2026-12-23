// Shared helpers for the 留言板 Pages Functions.
//
// Bindings (set in Cloudflare Pages → Settings):
//   BUCKET     R2 bucket for notes (photobooth Worker shares the bucket for booth photos)
//   STAFF_PIN  numeric staff password (secret)

export const RETAIN_DAYS = 60;
const HOUR = 3600e3;
const HKT = 8 * HOUR;

// Each event runs from 00:00 HKT on its day until 06:00 HKT the next morning,
// so uploads just after midnight still count for that night.
// 1213 提早由 12/12 00:00 HKT 開放（Rayson 12/12 要求，可以提前上載）。
// 1224 由 23/12 起正式公開，之後唔設完結（Rayson 23/12 要求：由而家開始所有上載都出正式版）。
// Anything outside these windows is treated as "test" and hidden from the public.
export const EVENTS = [
  { id: '1213', label: '石硤尾', title: '聖Joy同Join', date: '12月13日', start: hkt(2026, 12, 12, 0), end: hkt(2026, 12, 14, 6) },
  { id: '1224', label: '飛機庫', title: '尋星之旅', date: '平安夜', start: hkt(2026, 12, 23, 0), end: hkt(2099, 1, 1, 0) },
];

function hkt(y, m, d, h) {
  return Date.UTC(y, m - 1, d, h) - HKT;
}

export function eventFor(ms) {
  const e = EVENTS.find((e) => ms >= e.start && ms < e.end);
  return e ? e.id : 'test';
}

// 分場用影留言紙嘅時間（相片檔案時間），唔係上載時間：隔日先補上載都入返啱嗰場。
// 要喺過去 7 日內（最多快 5 分鐘），唔合理或者影相時間唔屬於任何一場，就用伺服器時間。
export function eventAt(clientMs, now = Date.now()) {
  const t = Number(clientMs);
  const ok = Number.isFinite(t) && t > 0 && t <= now + 5 * 60e3 && t >= now - 7 * 24 * HOUR;
  const shot = ok ? eventFor(t) : 'test';
  return shot === 'test' ? eventFor(now) : shot;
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


