// Fallback proxy for PubChem (only used if the browser cannot call PubChem directly).
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' };
export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const path = new URL(req.url).searchParams.get('path') || '';
  if (!/^\/rest\/(pug|pug_view)\//.test(path)) return new Response('bad path', { status: 400, headers: cors });
  const r = await fetch('https://pubchem.ncbi.nlm.nih.gov' + path);
  return new Response(await r.text(), { status: r.status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' } });
};
