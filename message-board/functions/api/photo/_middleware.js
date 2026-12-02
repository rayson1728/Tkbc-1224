// CORS so the photo booth app (a different site) can upload and read photos.
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'x-booth-key',
  'access-control-max-age': '86400',
};

export async function onRequest({ request, next }) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const res = await next();
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
  return out;
}
