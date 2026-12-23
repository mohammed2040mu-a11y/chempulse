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
    return env.ASSETS.fetch(request);
  }
};
