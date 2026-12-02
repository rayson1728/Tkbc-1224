import { json, staffOk, eventFor, isEvent, expired, randomId, invTs } from '../../_lib.js';

const UNDO_MS = 10 * 60e3;
const MAX_BYTES = 8 * 1024 * 1024;

// GET /api/notes?event=1224&cursor=...  → newest first
export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const event = url.searchParams.get('event') || '';
  if (!isEvent(event)) return json({ error: 'bad event' }, 400);
  if (event === 'test' && !staffOk(request, env)) return json({ error: 'pin' }, 401);

  const res = await env.BUCKET.list({
    prefix: `notes/${event}/`,
    limit: 40,
    cursor: url.searchParams.get('cursor') || undefined,
    include: ['customMetadata'],
  });
  const now = Date.now();
  const notes = res.objects
    .filter((o) => !expired(o.customMetadata?.created, now))
    .map((o) => ({
      id: o.key.slice('notes/'.length, -'.jpg'.length),
      url: `/img/${o.key}`,
      thumb: o.customMetadata?.thumb ? `/img/thumbs/${o.key.slice('notes/'.length)}` : `/img/${o.key}`,
      w: Number(o.customMetadata?.w) || 0,
      h: Number(o.customMetadata?.h) || 0,
    }));
  return json({ notes, cursor: res.truncated ? res.cursor : null });
}

// POST /api/notes  staff only
// multipart: full (JPEG), thumb (small JPEG for the corkboard), w, h
export async function onRequestPost({ request, env }) {
  if (!staffOk(request, env)) return json({ error: 'pin' }, 401);
  let form;
  try { form = await request.formData(); } catch { return json({ error: 'multipart only' }, 415); }
  const full = form.get('full');
  const thumb = form.get('thumb');
  if (!full || typeof full === 'string' || !full.size || full.size > MAX_BYTES) return json({ error: 'size' }, 413);
  if (full.type !== 'image/jpeg') return json({ error: 'jpeg only' }, 415);

  const now = Date.now();
  const event = eventFor(now);
  const id = `${event}/${invTs(now)}-${randomId()}`;
  const created = new Date(now).toISOString();
  const hasThumb = thumb && typeof thumb !== 'string' && thumb.size > 0 && thumb.size < MAX_BYTES;
  if (hasThumb) {
    await env.BUCKET.put(`thumbs/${id}.jpg`, await thumb.arrayBuffer(), {
      httpMetadata: { contentType: 'image/jpeg' },
      customMetadata: { created, event },
    });
  }
  await env.BUCKET.put(`notes/${id}.jpg`, await full.arrayBuffer(), {
    httpMetadata: { contentType: 'image/jpeg' },
    customMetadata: {
      created,
      event,
      thumb: hasThumb ? '1' : '',
      w: String(parseInt(form.get('w')) || 0),
      h: String(parseInt(form.get('h')) || 0),
    },
  });
  const count = await countEvent(env, event, now);
  return json({ id, event, created, count, undoUntil: new Date(now + UNDO_MS).toISOString() });
}

// DELETE /api/notes?id=...  staff only; within 10 minutes (test notes any time)
export async function onRequestDelete({ request, env }) {
  if (!staffOk(request, env)) return json({ error: 'pin' }, 401);
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!/^[0-9a-z]+\/[0-9]{13}-[a-z0-9]+$/.test(id)) return json({ error: 'bad id' }, 400);
  const key = `notes/${id}.jpg`;
  const head = await env.BUCKET.head(key);
  if (!head) return json({ error: 'not found' }, 404);
  const age = Date.now() - Date.parse(head.customMetadata?.created || 0);
  if (head.customMetadata?.event !== 'test' && age > UNDO_MS) return json({ error: 'too late' }, 403);
  await env.BUCKET.delete([key, `thumbs/${id}.jpg`]);
  return json({ ok: true });
}

async function countEvent(env, event, now) {
  let n = 0;
  let cursor;
  do {
    const res = await env.BUCKET.list({ prefix: `notes/${event}/`, cursor, include: ['customMetadata'] });
    n += res.objects.filter((o) => !expired(o.customMetadata?.created, now)).length;
    cursor = res.truncated ? res.cursor : undefined;
  } while (cursor);
  return n;
}
