// Shared lab data (instruments, calibration, departments) in Netlify Blobs.
// GET: anyone with the app. PUT: needs the admin PIN (ADMIN_PIN env var).
import { getStore } from '@netlify/blobs';
import { timingSafeEqual, createHash } from 'node:crypto';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Pin', 'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS', 'Content-Type': 'application/json' };
const h = (x) => createHash('sha256').update(String(x)).digest();

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const store = getStore('chempulse-lab');
  if (req.method === 'GET') {
    const data = await store.get('data', { type: 'json' });
    return data ? new Response(JSON.stringify(data), { headers: cors }) : new Response('{"error":"empty"}', { status: 404, headers: cors });
  }
  if (req.method === 'PUT') {
    if (!process.env.ADMIN_PIN || !timingSafeEqual(h(req.headers.get('x-admin-pin') || ''), h(process.env.ADMIN_PIN)))
      return new Response('{"error":"pin"}', { status: 401, headers: cors });
    let data; try { data = await req.json(); } catch (e) { return new Response('{"error":"bad json"}', { status: 400, headers: cors }); }
    if (!data || typeof data.INSTRUMENTS !== 'object' || typeof data.DEPARTMENTS !== 'object' || JSON.stringify(data).length > 200000)
      return new Response('{"error":"bad shape"}', { status: 400, headers: cors });
    data.updated = new Date().toISOString();
    await store.setJSON('data', data);
    return new Response('{"ok":true}', { headers: cors });
  }
  return new Response('{"error":"method"}', { status: 405, headers: cors });
};
