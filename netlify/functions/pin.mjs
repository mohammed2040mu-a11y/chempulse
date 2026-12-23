// Admin PIN check on the server. Set ADMIN_PIN in Netlify > Site settings > Environment variables.
import { timingSafeEqual, createHash } from 'node:crypto';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Content-Type': 'application/json' };
const tries = new Map(); // simple per-instance throttle

export default async (req, context) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return new Response('{"ok":false}', { status: 405, headers: cors });
  const expected = process.env.ADMIN_PIN;
  if (!expected) return new Response('{"ok":false,"error":"ADMIN_PIN not set"}', { status: 500, headers: cors });
  const ip = (context && context.ip) || 'x';
  const n = (tries.get(ip) || 0) + 1; tries.set(ip, n);
  if (n > 10) return new Response('{"ok":false,"error":"too many attempts"}', { status: 429, headers: cors });
  let pin = ''; try { pin = String((await req.json()).pin || ''); } catch (e) {}
  const h = (x) => createHash('sha256').update(x).digest();
  const ok = timingSafeEqual(h(pin), h(expected));
  if (ok) tries.delete(ip);
  return new Response(JSON.stringify({ ok }), { headers: cors });
};
