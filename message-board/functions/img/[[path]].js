import { expired } from '../_lib.js';

// GET /img/notes/..., /img/thumbs/... or /img/photos/<code>/... → serve the JPEG from R2
export async function onRequestGet({ params, request, env }) {
  const key = (params.path || []).join('/');
  if (!/^(notes|thumbs|photos)\/[A-Za-z0-9_\/-]+\.jpg$/.test(key) || key.includes('..')) {
    return new Response('Not found', { status: 404 });
  }
  const obj = await env.BUCKET.get(key);
  if (!obj || expired(obj.customMetadata?.created)) return new Response('Not found', { status: 404 });

  const headers = new Headers({
    'content-type': 'image/jpeg',
    'cache-control': 'public, max-age=86400',
    etag: obj.httpEtag,
  });
  const dl = new URL(request.url).searchParams.get('dl');
  if (dl && /^[A-Za-z0-9_.-]{1,60}$/.test(dl)) headers.set('content-disposition', `attachment; filename="${dl}"`);
  return new Response(obj.body, { headers });
}
