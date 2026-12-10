import { json, staffOk, EVENTS } from '../_lib.js';

// POST /api/auth  (header X-Staff-Pin) → checks the staff password
export async function onRequestPost({ request, env }) {
  await new Promise((r) => setTimeout(r, 400)); // slow down guessing a little
  if (!staffOk(request, env)) return json({ ok: false }, 401);
  return json({ ok: true });
}

// GET /api/auth → public event list for the board tabs
export async function onRequestGet() {
  return json({ events: EVENTS.map(({ id, label, title, date, start, end }) => ({ id, label, title, date, start, end })), now: Date.now() });
}
