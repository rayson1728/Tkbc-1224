import { json, staffOk } from '../../_lib.js';
import { getState, putState, PAPER_TRAY, INK_PER_CART } from '../../_print.js';

// POST /api/print/state  (staff)  { paused?, paperLeft?, inkLeft?, refillPaper?, newInk? }
export async function onRequestPost({ request, env }) {
  if (!staffOk(request, env)) return json({ error: 'pin' }, 401);
  const b = await request.json().catch(() => ({}));
  const s = await getState(env);
  const n = (v, max) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));

  if (b.refillPaper) s.paperLeft = PAPER_TRAY;
  if (b.newInk) s.inkLeft = INK_PER_CART;
  if (b.paperLeft != null) s.paperLeft = n(b.paperLeft, PAPER_TRAY);
  if (b.inkLeft != null) s.inkLeft = n(b.inkLeft, INK_PER_CART);

  if (b.paused === true) Object.assign(s, { paused: true, pauseReason: 'staff', pauseMsg: '' });
  if (b.paused === false) Object.assign(s, { paused: false, pauseReason: '', pauseMsg: '' });
  // Refilling what ran out lifts the automatic pause.
  if ((b.refillPaper || b.paperLeft > 0) && s.pauseReason === 'paper') Object.assign(s, { paused: false, pauseReason: '', pauseMsg: '' });
  if ((b.newInk || b.inkLeft > 0) && s.pauseReason === 'ink') Object.assign(s, { paused: false, pauseReason: '', pauseMsg: '' });

  await putState(env, s);
  return json({ ok: true, state: s });
}
