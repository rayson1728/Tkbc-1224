// Print queue for the photo booth → MacBook → Canon SELPHY CP1300.
//
// R2 layout:
//   print/jobs/<code>.json   one job per 4R (key = photo code, so a retried upload never prints twice)
//   print/state.json         queue state: paused, paper / ink counters, last word from the Mac agent
//
// Job status: queued → printing → done
//                     ↘ error (requeued at the front + queue paused)   cancelled (staff)

export const SEC_PER_PRINT = 47;     // CP1300 postcard ≈ 47 s
export const PAPER_TRAY = 18;        // paper cassette holds 18 sheets
export const INK_PER_CART = 36;      // KP-108IN: one ribbon = 36 prints
const STALE_MS = 5 * 60e3;           // a "printing" job with no word for 5 min goes back to the queue
const SHOW_MS = 36 * 3600e3;         // queue page shows the last 36 hours

const STATE_KEY = 'print/state.json';
const jobKey = (code) => `print/jobs/${code}.json`;

export const DEFAULT_STATE = {
  paused: false,
  pauseReason: '',            // '', 'staff', 'paper', 'ink', 'error'
  paperLeft: PAPER_TRAY,
  inkLeft: INK_PER_CART,
  agent: null,                // { seen, printer, status, version }
};

export async function getState(env) {
  const obj = await env.BUCKET.get(STATE_KEY);
  const s = obj ? await obj.json().catch(() => ({})) : {};
  return { ...DEFAULT_STATE, ...s };
}

export async function putState(env, s) {
  await env.BUCKET.put(STATE_KEY, JSON.stringify(s), { httpMetadata: { contentType: 'application/json' } });
  return s;
}

// The whole job lives in the object's customMetadata, so one list() call reads the full queue
// (no per-job get — keeps R2 reads low while the Mac and the queue page poll every few seconds).
const parse = (o) => { try { return JSON.parse(o?.customMetadata?.j || 'null'); } catch { return null; } };

export async function getJob(env, code) {
  return parse(await env.BUCKET.head(jobKey(code)));
}

export async function putJob(env, job) {
  job.updated = Date.now();
  await env.BUCKET.put(jobKey(job.code), '', {
    customMetadata: { created: new Date(job.created).toISOString(), j: JSON.stringify(job) },
  });
  return job;
}

// Called by the photo upload. Returns the job, or the existing one if this code was already queued.
export async function enqueue(env, { code, seat, name, event, reprint }) {
  const old = await getJob(env, code);
  if (old) {
    // reprint = booth 撳「打印」：印完 / 取消咗嘅再排一次；排緊 / 印緊就唔重複
    if (reprint && (old.status === 'done' || old.status === 'cancelled')) {
      const now = Date.now();
      return putJob(env, Object.assign(old, { status: 'queued', queuedAt: now, front: false, error: '', copies: (old.copies || 1) + (old.status === 'done' ? 1 : 0) }));
    }
    return old;
  }
  const now = Date.now();
  return putJob(env, { code, event: event || '', seat: seat || '', name: (name || '').slice(0, 24), status: 'queued', created: now, queuedAt: now, copies: 1, attempts: 0, error: '' });
}

export async function listJobs(env, now = Date.now()) {
  const out = [];
  let cursor;
  do {
    const res = await env.BUCKET.list({ prefix: 'print/jobs/', cursor, include: ['customMetadata'] });
    const fresh = res.objects.filter((o) => now - Date.parse(o.customMetadata?.created || 0) < SHOW_MS);
    out.push(...fresh.map(parse).filter(Boolean));
    cursor = res.truncated ? res.cursor : undefined;
  } while (cursor);
  return out;
}

// Queue order: front-of-line jobs (errors put back) first, then oldest queuedAt.
export function ordered(jobs) {
  return jobs.filter((j) => j.status === 'queued').sort((a, b) => (b.front ? 1 : 0) - (a.front ? 1 : 0) || a.queuedAt - b.queuedAt);
}

export function isStale(job, now = Date.now()) {
  return job.status === 'printing' && now - (job.updated || job.startedAt || 0) > STALE_MS;
}

// What the queue page needs: jobs with position + ETA.
export function snapshot(jobs, state, now = Date.now()) {
  const printing = jobs.find((j) => j.status === 'printing');
  const queue = ordered(jobs);
  const left = printing ? Math.max(5, SEC_PER_PRINT - (now - printing.startedAt) / 1000) : 0;
  queue.forEach((j, i) => {
    j.position = i + 1;
    j.etaSec = Math.round(left + i * SEC_PER_PRINT + (printing ? 0 : SEC_PER_PRINT));
  });
  const done = jobs.filter((j) => j.status === 'done').sort((a, b) => b.doneAt - a.doneAt);
  const other = jobs.filter((j) => j.status === 'cancelled').sort((a, b) => b.updated - a.updated);
  return {
    now,
    secPerPrint: SEC_PER_PRINT,
    paperTray: PAPER_TRAY,
    inkPerCart: INK_PER_CART,
    state,
    printing: printing || null,
    queue,
    done: done.slice(0, 40),
    cancelled: other.slice(0, 20),
    counts: { queued: queue.length, done: done.length, cancelled: other.length },
  };
}

// Mark a printed sheet: count paper + ink down, auto-pause when either runs out.
export function usedOneSheet(state) {
  state.paperLeft = Math.max(0, (state.paperLeft ?? PAPER_TRAY) - 1);
  state.inkLeft = Math.max(0, (state.inkLeft ?? INK_PER_CART) - 1);
  if (state.inkLeft === 0) Object.assign(state, { paused: true, pauseReason: 'ink' });
  else if (state.paperLeft === 0) Object.assign(state, { paused: true, pauseReason: 'paper' });
  return state;
}
