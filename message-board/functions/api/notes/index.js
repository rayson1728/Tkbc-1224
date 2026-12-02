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
      w: Number(o.customMetadata?.w) || 0,
      h: Number(o.customMetadata?.h) || 0,
    }));
  return json({ notes, cursor: res.truncated ? res.cursor : null });
}

// POST /api/notes  (body = JPEG, ?w=&h=)  staff only
export async function onRequestPost({ request, env }) {
  if (!staffOk(request, env)) return json({ error: 'pin' }, 401);
  const type = request.headers.get('content-type') || '';
  if (!type.startsWith('image/jpeg')) return json({ error: 'jpeg only' }, 415);
  const body = await request.arrayBuffer();
  if (!body.byteLength || body.byteLength > MAX_BYTES) return json({ error: 'size' }, 413);

  const url = new URL(request.url);
  const now = Date.now();
  const event = eventFor(now);
  const id = `${event}/${invTs(now)}-${randomId()}`;
  const created = new Date(now).toISOString();
  await env.BUCKET.put(`notes/${id}.jpg`, body, {
    httpMetadata: { contentType: 'image/jpeg' },
    customMetadata: {
      created,
      event,
      w: String(parseInt(url.searchParams.get('w')) || 0),
      h: String(parseInt(url.searchParams.get('h')) || 0),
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
  await env.BUCKET.delete(key);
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
