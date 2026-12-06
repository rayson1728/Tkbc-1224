import { json, staffOk, boothOk } from '../../_lib.js';
import { getState, listJobs, snapshot } from '../../_print.js';

// GET /api/print  (staff PIN or booth key) → the whole queue for the 打印隊列 page
export async function onRequestGet({ request, env }) {
  if (!staffOk(request, env) && !boothOk(request, env)) return json({ error: 'pin' }, 401);
  const [state, jobs] = await Promise.all([getState(env), listJobs(env)]);
  return json(snapshot(jobs, state));
}
