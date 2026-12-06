import { json, staffOk } from '../_lib.js';

// DELETE /api/test  staff only → removes every test note and test booth photo
export async function onRequestDelete({ request, env }) {
  if (!staffOk(request, env)) return json({ error: 'pin' }, 401);
  let removed = 0;

  removed += await deleteWhere(env, 'notes/test/', () => true);
  removed += await deleteWhere(env, 'thumbs/test/', () => true);
  removed += await deleteWhere(env, 'photos/', (o) => o.customMetadata?.event === 'test');
  removed += await deleteWhere(env, 'print/jobs/', (o) => /"event":"test"/.test(o.customMetadata?.j || ''));
  return json({ ok: true, removed });
}

async function deleteWhere(env, prefix, keep) {
  let n = 0;
  let cursor;
  do {
    const res = await env.BUCKET.list({ prefix, cursor, include: ['customMetadata'] });
    const keys = res.objects.filter(keep).map((o) => o.key);
    if (keys.length) await env.BUCKET.delete(keys);
    n += keys.length;
    cursor = res.truncated ? res.cursor : undefined;
  } while (cursor);
  return n;
}
