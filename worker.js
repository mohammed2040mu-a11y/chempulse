// Cloudflare Worker entry: /api/ask goes to Dr. Nova; everything else is served from the static files.
import { onRequestPost, onRequestOptions } from './functions/api/ask.js';
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/ask') {
      if (request.method === 'OPTIONS') return onRequestOptions();
      if (request.method === 'POST') return onRequestPost({ request, env });
      return new Response('Method not allowed', { status: 405 });
    }
    // Voice models for the in-app natural voice: served from our own address (Hugging Face blocks
    // direct browser downloads), cached at Cloudflare so each file is fetched from Hugging Face once.
    if (url.pathname.startsWith('/voices/')) {
      const rest = url.pathname.slice('/voices/'.length);
      if (!/^[a-z]{2}\/[a-zA-Z_]+\/[a-z_]+\/[a-z_]+\/[\w.-]+\.onnx(\.json)?$/.test(rest) && rest !== 'voices.json') return new Response('not found', { status: 404 });
      const cache = caches.default, key = new Request(url.origin + url.pathname);
      let hit = await cache.match(key);
      if (hit) return hit;
      const up = await fetch('https://huggingface.co/diffusionstudio/piper-voices/resolve/main/' + rest, { redirect: 'follow' });
      if (!up.ok) return new Response('voice file unavailable', { status: 502 });
      const res = new Response(up.body, { headers: { 'Content-Type': rest.endsWith('.json') ? 'application/json' : 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable' } });
      ctx.waitUntil(cache.put(key, res.clone()));
      return res;
    }
    // Clinical and Matrix screens were removed: their old links open the scanner
    if (/^\/(chem-dashboard-clinical|chem-matrix)(\/|$)/.test(url.pathname)) return Response.redirect(url.origin + '/scanner-main/ChemPulseScanner.html', 302);
    if (/^\/chem-command-hub(\/|$)/.test(url.pathname)) return Response.redirect(url.origin + '/chem-dashboard/ChemPulseDashboard.html', 302);
    return env.ASSETS.fetch(request);
  }
};
