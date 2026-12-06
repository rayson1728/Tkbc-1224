import { json, staffOk, boothOk, CODE_RE } from '../../_lib.js';
import { getState, putState, getJob, putJob, usedOneSheet } from '../../_print.js';
import { readBody, text } from './claim.js';

// POST /api/print/:code  { action, error? }
//
// Mac agent (X-Booth-Key), plain-text answer = the job's status afterwards:
//   ping   still printing (keeps the job from going stale). Answer "cancelled" → agent stops the CUPS job.
//   done   printed → paper/ink counters −1 (auto-pause when 0)
//   error  printer problem → job goes back to the FRONT of the queue and the queue pauses
//   release  couldn't start (e.g. photo download failed) → back to the front, no pause
//
// Staff (X-Staff-Pin), JSON answer:
//   cancel   take it out of the queue (or stop it if printing)
//   reprint  print again (done/cancelled → back of the queue)
//   top      move a queued job to the front
export async function onRequestPost({ params, request, env }) {
  const code = String(params.code);
  if (!CODE_RE.test(code)) return json({ error: 'bad code' }, 400);
  const staff = staffOk(request, env);
  const agent = !staff && boothOk(request, env);
  if (!staff && !agent) return json({ error: 'pin' }, 401);

  const body = await readBody(request);
  const action = String(body.action || '');
  const job = await getJob(env, code);
  if (!job) return agent ? text('missing', 404) : json({ error: 'not found' }, 404);
  const now = Date.now();

  if (agent) {
    if (action === 'ping') {
      if (job.status === 'printing') await putJob(env, job);
      return text(job.status);
    }
    if (job.status !== 'printing') return text(job.status); // staff cancelled meanwhile
    if (action === 'done') {
      Object.assign(job, { status: 'done', doneAt: now, error: '' });
      await putJob(env, job);
      await putState(env, usedOneSheet(await getState(env)));
      return text('done');
    }
    if (action === 'release') {
      Object.assign(job, { status: 'queued', front: true, error: String(body.error || '').slice(0, 200) });
      await putJob(env, job);
      return text('queued');
    }
    if (action === 'error') {
      Object.assign(job, { status: 'queued', front: true, error: String(body.error || '打印機出錯').slice(0, 200) });
      await putJob(env, job);
      const state = await getState(env);
      const reason = /paper|media|紙/i.test(job.error) ? 'paper' : /ink|ribbon|marker|色帶/i.test(job.error) ? 'ink' : 'error';
      Object.assign(state, { paused: true, pauseReason: reason, pauseMsg: job.error });
      await putState(env, state);
      return text('queued');
    }
    return text('bad action', 400);
  }

  if (action === 'cancel') {
    if (job.status === 'queued' || job.status === 'printing') Object.assign(job, { status: 'cancelled', front: false });
  } else if (action === 'reprint') {
    if (job.status === 'done' || job.status === 'cancelled') {
      Object.assign(job, { status: 'queued', queuedAt: now, front: false, copies: (job.copies || 1) + (job.status === 'done' ? 1 : 0), error: '' });
    }
  } else if (action === 'top') {
    if (job.status === 'queued') job.front = true;
  } else {
    return json({ error: 'bad action' }, 400);
  }
  await putJob(env, job);
  return json({ ok: true, job });
}
