import { json, boothOk, eventFor, expired, CODE_RE } from '../../_lib.js';

const FILES = ['4r', 'p1', 'p2', 'p3', 'p4'];
const MAX_BYTES = 15 * 1024 * 1024;

// GET /api/photo/:code → the guest's boarding pass + 4 photos (only by the random code)
export async function onRequestGet({ params, env }) {
  const code = String(params.code);
  if (!CODE_RE.test(code)) return json({ error: 'bad code' }, 400);
  const res = await env.BUCKET.list({ prefix: `photos/${code}/`, include: ['customMetadata'] });
  const objs = res.objects.filter((o) => !expired(o.customMetadata?.created));
  if (!objs.length) return json({ error: 'not found' }, 404);

  const byName = Object.fromEntries(objs.map((o) => [o.key.split('/').pop().replace(/\.jpg$/, ''), o]));
  const meta = objs[0].customMetadata || {};
  return json({
    code,
    event: meta.event,
    seat: meta.seat || '',
    created: meta.created,
    pass: byName['4r'] ? `/img/photos/${code}/4r.jpg` : null,
    photos: ['p1', 'p2', 'p3', 'p4'].filter((n) => byName[n]).map((n) => `/img/photos/${code}/${n}.jpg`),
  });
}

// POST /api/photo/:code  (header X-Booth-Key, multipart: 4r, p1..p4, seat)
// Called by the photo booth app after saving a 4R.
export async function onRequestPost({ params, request, env }) {
  if (!boothOk(request, env)) return json({ error: 'key' }, 401);
  const code = String(params.code);
  if (!CODE_RE.test(code)) return json({ error: 'bad code' }, 400);

  const form = await request.formData();
  const now = Date.now();
  const customMetadata = {
    created: new Date(now).toISOString(),
    event: eventFor(now),
    seat: String(form.get('seat') || '').slice(0, 8),
  };
  let saved = 0;
  for (const name of FILES) {
    const file = form.get(name);
    if (!file || typeof file === 'string') continue;
    if (file.size > MAX_BYTES) return json({ error: `${name} too big` }, 413);
    await env.BUCKET.put(`photos/${code}/${name}.jpg`, await file.arrayBuffer(), {
      httpMetadata: { contentType: 'image/jpeg' },
      customMetadata,
    });
    saved++;
  }
  if (!saved) return json({ error: 'no files' }, 400);
  return json({ ok: true, saved, event: customMetadata.event });
}
