import { json, staffOk, expired, isEvent, CODE_RE, TAGS, setPhotoTag } from '../_lib.js';

// 同工相片後台 /photos 用
// GET /api/photos?event=1224&tag=cg   staff only → all booth photos, newest first
export async function onRequestGet({ request, env }) {
  if (!staffOk(request, env)) return json({ error: 'pin' }, 401);
  const url = new URL(request.url);
  const event = url.searchParams.get('event') || '';
  const tag = url.searchParams.get('tag') || '';
  if (event && !isEvent(event)) return json({ error: 'bad event' }, 400);

  const now = Date.now();
  const photos = [];
  let cursor;
  do {
    const res = await env.BUCKET.list({ prefix: 'photos/', cursor, include: ['customMetadata'] });
    for (const o of res.objects) {
      if (!o.key.endsWith('/4r.jpg')) continue;
      const m = o.customMetadata || {};
      if (expired(m.created, now)) continue;
      if (event && m.event !== event) continue;
      if (tag && m.tag !== tag) continue;
      let name = '';
      try { name = decodeURIComponent(m.name || ''); } catch {}
      photos.push({ code: o.key.split('/')[1], event: m.event || 'test', seat: m.seat || '', name, tag: m.tag || '', created: m.created, size: o.size });
    }
    cursor = res.truncated ? res.cursor : undefined;
  } while (cursor);
  photos.sort((a, b) => String(b.created).localeCompare(String(a.created)));
  return json({ photos, tags: TAGS });
}

// POST /api/photos  staff only, JSON { code, tag }  → 手動加 / 拎走 tag（tag '' = 拎走）
export async function onRequestPost({ request, env }) {
  if (!staffOk(request, env)) return json({ error: 'pin' }, 401);
  const { code, tag = '' } = await request.json().catch(() => ({}));
  if (!CODE_RE.test(String(code || ''))) return json({ error: 'bad code' }, 400);
  if (tag && !TAGS[tag]) return json({ error: 'bad tag' }, 400);
  const n = await setPhotoTag(env, String(code), tag);
  return n ? json({ ok: true }) : json({ error: 'not found' }, 404);
}
