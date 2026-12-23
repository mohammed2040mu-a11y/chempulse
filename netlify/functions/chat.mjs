// Shared Lab Ops / EHS chat stored in Netlify Blobs (no extra database needed).
import { getStore } from '@netlify/blobs';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Content-Type': 'application/json' };

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const store = getStore('chempulse-chat');
  const list = (await store.get('messages', { type: 'json' })) || [];
  if (req.method === 'GET') return new Response(JSON.stringify({ messages: list.slice(-200) }), { headers: cors });
  if (req.method === 'POST') {
    let m; try { m = await req.json(); } catch (e) { return new Response('{"error":"bad json"}', { status: 400, headers: cors }); }
    const text = String(m.text || '').trim().slice(0, 1000);
    const who = String(m.who || 'Bench').trim().slice(0, 60);
    if (!text) return new Response('{"error":"empty"}', { status: 400, headers: cors });
    list.push({ t: Date.now(), who, text });
    await store.setJSON('messages', list.slice(-500));
    return new Response('{"ok":true}', { headers: cors });
  }
  return new Response('{"error":"method"}', { status: 405, headers: cors });
};
