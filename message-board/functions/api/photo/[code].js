import { json, boothOk, eventFor, expired, CODE_RE, TAGS, setPhotoTag } from '../../_lib.js';
import { enqueue, getState, listJobs, snapshot } from '../../_print.js';

// form field → R2 file name. printjpg = 打印版（四邊出血位），只係 MacBook 用
const FILES = [['4r', '4r'], ['printjpg', 'print']];
const MAX_BYTES = 15 * 1024 * 1024;

// GET /api/photo/:code → the guest's 4R boarding pass (only by the random code)
export async function onRequestGet({ params, env }) {
  const code = String(params.code);
  if (!CODE_RE.test(code)) return json({ error: 'bad code' }, 400);
  const res = await env.BUCKET.list({ prefix: `photos/${code}/`, include: ['customMetadata'] });
  const objs = res.objects.filter((o) => o.key.endsWith('/4r.jpg') && !expired(o.customMetadata?.created));
  if (!objs.length) return json({ error: 'not found' }, 404);

  const byName = Object.fromEntries(objs.map((o) => [o.key.split('/').pop().replace(/\.jpg$/, ''), o]));
  const meta = objs[0].customMetadata || {};
  return json({
    code,
    event: meta.event,
    seat: meta.seat || '',
    created: meta.created,
    pass: byName['4r'] ? `/img/photos/${code}/4r.jpg` : null,
  });
}

// POST /api/photo/:code  (header X-Booth-Key, multipart: 4r, printjpg?, seat, name?, tag?, print?, reprint?)
// tag=cg → 客人揀咗「領取數碼檔（慈光家人）」。只送 tag 唔送相 = 幫已上載嘅相加 tag。
// Called by the photo booth app after saving a 4R. print=1 also puts it in the print queue
// (once per code — a retried upload never prints twice).
export async function onRequestPost({ params, request, env }) {
  if (!boothOk(request, env)) return json({ error: 'key' }, 401);
  const code = String(params.code);
  if (!CODE_RE.test(code)) return json({ error: 'bad code' }, 400);

  const form = await request.formData();
  const tag = String(form.get('tag') || '');
  if (tag && !TAGS[tag]) return json({ error: 'bad tag' }, 400);
  const hasFile = FILES.some(([field]) => { const f = form.get(field); return f && typeof f !== 'string'; });
  if (!hasFile && tag) {
    const n = await setPhotoTag(env, code, tag);
    return n ? json({ ok: true, tagged: n }) : json({ error: 'not found' }, 404);
  }

  const now = Date.now();
  // 再上載（例如再印）冇帶 tag / 名都唔好洗走之前嗰個
  const prev = (await env.BUCKET.head(`photos/${code}/4r.jpg`))?.customMetadata || {};
  const name = String(form.get('name') || '').slice(0, 40);
  const customMetadata = {
    created: new Date(now).toISOString(),
    event: eventFor(now),
    seat: String(form.get('seat') || '').slice(0, 8),
    name: name ? encodeURIComponent(name) : prev.name || '',
    tag: tag || prev.tag || '',
  };
  let saved = 0;
  for (const [field, name] of FILES) {
    const file = form.get(field);
    if (!file || typeof file === 'string') continue;
    if (file.size > MAX_BYTES) return json({ error: `${name} too big` }, 413);
    await env.BUCKET.put(`photos/${code}/${name}.jpg`, await file.arrayBuffer(), {
      httpMetadata: { contentType: 'image/jpeg' },
      customMetadata,
    });
    saved++;
  }
  if (!saved) return json({ error: 'no files' }, 400);
  let print = null;
  if (String(form.get('print') || '') === '1') {
    const job = await enqueue(env, { code, seat: customMetadata.seat, name: String(form.get('name') || ''), event: customMetadata.event, reprint: String(form.get('reprint') || '') === '1' });
    const snap = snapshot(await listJobs(env), await getState(env));
    const mine = snap.queue.find((j) => j.code === code);
    print = { status: job.status, position: mine?.position || 0, etaSec: mine?.etaSec || 0, paused: snap.state.paused };
  }
  return json({ ok: true, saved, event: customMetadata.event, print });
}
