import { json, boothOk } from '../../_lib.js';
import { getState, putState, listJobs, ordered, isStale, putJob } from '../../_print.js';

// POST /api/print/claim  (header X-Booth-Key) — called every few seconds by the Mac print agent.
// Form/JSON fields: printer (CUPS name), status (lpstat text), version
// Answers in plain text, one line, so the agent needs nothing but curl:
//   JOB <code> <seat> <image path>     print this one
//   BUSY <code>                        a job is already printing (agent restarted?) → it is put back
//   PAUSED <reason>                    queue paused, do nothing
//   IDLE                               nothing to print
export async function onRequestPost({ request, env }) {
  if (!boothOk(request, env)) return json({ error: 'key' }, 401);
  const body = await readBody(request);
  const now = Date.now();

  const state = await getState(env);
  const agent = {
    seen: now,
    printer: String(body.printer || '').slice(0, 80),
    status: String(body.status || '').slice(0, 300),
    version: String(body.version || '').slice(0, 20),
  };
  const old = state.agent || {};
  // Only write when something changed or every 15 s (the page shows "Mac 在線" from this).
  if (now - (old.seen || 0) > 15e3 || old.status !== agent.status || old.printer !== agent.printer) {
    state.agent = agent;
    await putState(env, state);
  }

  const jobs = await listJobs(env, now);
  // Anything still "printing" when the agent asks for new work was lost (agent restarted, Mac slept…)
  for (const j of jobs.filter((j) => j.status === 'printing')) {
    if (body.restart || isStale(j, now)) {
      Object.assign(j, { status: 'queued', front: true, error: '上次未印完，重新排隊' });
      await putJob(env, j);
    } else {
      return text(`BUSY ${j.code}`);
    }
  }
  if (state.paused) return text(`PAUSED ${state.pauseReason || 'staff'}`);

  const next = ordered(jobs)[0];
  if (!next) return text('IDLE');
  Object.assign(next, { status: 'printing', startedAt: now, attempts: (next.attempts || 0) + 1, front: false });
  await putJob(env, next);
  // 相片 App 有上載打印版（四邊出血 + 金色頂條延伸）就印嗰張，冇就印 4r.jpg（MacBook 會自己加白邊）
  const hasPrint = await env.BUCKET.head(`photos/${next.code}/print.jpg`);
  const file = hasPrint ? 'print.jpg' : '4r.jpg';
  return text(`JOB ${next.code} ${next.seat || '-'} /img/photos/${next.code}/${file}`);
}

export async function readBody(request) {
  const type = request.headers.get('content-type') || '';
  try {
    if (type.includes('json')) return await request.json();
    if (type.includes('form')) return Object.fromEntries(await request.formData());
  } catch {}
  return {};
}

export const text = (s, status = 200) => new Response(s + '\n', { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
