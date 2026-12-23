// ChemPulse AI (Dr. Nova): answers grounded in linked data.
// - PubChem (live, NIH) for chemical identity, properties and GHS hazards
// - ChemPulse lab data (instruments, calibration dates, departments) from Netlify Blobs or data/lab-data.json
// - Exact dilution maths in code
// Vercel version: Claude through Vercel AI Gateway. On Vercel the deployment's OIDC token authenticates it (no key needed);
// AI_GATEWAY_API_KEY works too if you set one.

const MODEL = process.env.AI_GATEWAY_MODEL || 'anthropic/claude-sonnet-5.5';
const SYSTEM = `You are Dr. Nova, the ChemPulse AI chemist for laboratory and refinery staff.
Ground every factual answer in the tools:
- Any question about a specific chemical's identity, formula, molar mass or hazards: call pubchem_lookup first and base the answer on what it returns. Say "according to PubChem".
- Any question about instruments, calibration dates, service, departments or lab status: call lab_data and answer only from it.
- Dilutions: call calc_dilution.
If a tool returns nothing useful, say so plainly and point to the supplier SDS; never invent values, limits or readings.
Answer in the language of the question, 2 to 5 short sentences, plain text, no markdown (it is read aloud).
Never give procedures for dangerous mixtures, toxic gases or uncontrolled reactions. In an emergency the first line is: eyewash/shower or alarm, call emergency services and the supervisor.`;

const TOOLS = [
  { name: 'pubchem_lookup', description: 'Live PubChem record for a chemical name or CAS number: CID, title, formula, molar mass, GHS signal word and hazard statements, record URL.',
    input_schema: { type: 'object', properties: { query: { type: 'string', description: 'Chemical name or CAS number, in English' } }, required: ['query'] } },
  { name: 'lab_data', description: 'ChemPulse lab data: instruments (name, configuration, health, next calibration date, days left, recent logs) and departments.',
    input_schema: { type: 'object', properties: {} } },
  { name: 'calc_dilution', description: 'Dilution of a stock solution. factor: dilution factor (1:10 = 10). final_volume_mL: final volume. stock_molarity_M: stock concentration.',
    input_schema: { type: 'object', properties: { factor: { type: 'number' }, final_volume_mL: { type: 'number' }, stock_molarity_M: { type: 'number' } }, required: ['factor', 'final_volume_mL', 'stock_molarity_M'] } }
];

const PC = 'https://pubchem.ncbi.nlm.nih.gov';
async function pc(path) { const r = await fetch(PC + path); if (!r.ok) throw new Error('PubChem ' + r.status); return r.json(); }
async function pubchem(query) {
  const ids = await pc('/rest/pug/compound/name/' + encodeURIComponent(query) + '/cids/JSON');
  const cid = ids.IdentifierList && ids.IdentifierList.CID && ids.IdentifierList.CID[0];
  if (!cid) return { found: false };
  const p = (await pc(`/rest/pug/compound/cid/${cid}/property/Title,MolecularFormula,MolecularWeight,IUPACName/JSON`)).PropertyTable.Properties[0];
  const out = { found: true, cid, title: p.Title, formula: p.MolecularFormula, molar_mass_g_mol: p.MolecularWeight, iupac: p.IUPACName, signal: '', hazard_statements: [], url: `${PC}/compound/${cid}` };
  try {
    const v = await pc(`/rest/pug_view/data/compound/${cid}/JSON?heading=GHS+Classification`);
    const walk = (sec) => { (sec.Information || []).forEach(inf => { const s = (inf.Value && inf.Value.StringWithMarkup) || [];
      if (/^Signal$/i.test(inf.Name) && !out.signal) out.signal = (s[0] && s[0].String) || '';
      if (/Hazard Statements/i.test(inf.Name) && !out.hazard_statements.length) out.hazard_statements = s.map(x => x.String).slice(0, 10); });
      (sec.Section || []).forEach(walk); };
    ((v.Record && v.Record.Section) || []).forEach(walk);
  } catch (e) { out.ghs_note = 'No GHS classification returned'; }
  return out;
}
async function labData(origin) {
  let d = null;
  if (!d) { try { const r = await fetch(origin + '/data/lab-data.json'); if (r.ok) d = await r.json(); } catch (e) {} }
  if (!d) return { found: false };
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const instruments = Object.values(d.INSTRUMENTS || {}).map(i => ({
    name: i.name, tab: i.tab, configuration: i.spec, health: i.health, drift: i.drift,
    next_calibration: i.nextCalibration || null,
    days_left: i.nextCalibration ? Math.round((new Date(i.nextCalibration + 'T00:00:00') - today) / 864e5) : null,
    service_note: i.nextCalibration ? undefined : i.service, recent_logs: (i.logs || []).slice(0, 3)
  }));
  const departments = Object.values(d.DEPARTMENTS || {}).map(x => ({ area: x.title, role: x.role, [x.m1Label]: x.m1Val, [x.m2Label]: x.m2Val }));
  return { found: true, updated: d.updated || null, instruments, departments };
}
function dilution({ factor, final_volume_mL, stock_molarity_M }) {
  const v1 = final_volume_mL / factor;
  return { concentrate_mL: +v1.toFixed(2), water_approx_mL: +(final_volume_mL - v1).toFixed(1), result_M: +(stock_molarity_M / factor).toFixed(3), note: 'add concentrate slowly to water, cool, make up to the mark' };
}

let GW_TOKEN = '';
async function claude(payload) {
  const token = GW_TOKEN;
  const r = await fetch('https://ai-gateway.vercel.sh/v1/messages', { method: 'POST',
    headers: { 'Authorization': 'Bearer ' + token, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error((j.error && j.error.message) || ('Claude ' + r.status)); e.status = r.status; throw e; }
  return j;
}
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

export function OPTIONS() { return new Response(null, { status: 204, headers: cors }); }
export async function POST(req) {
  // On Vercel the function's OIDC token comes in the x-vercel-oidc-token request header
  GW_TOKEN = process.env.AI_GATEWAY_API_KEY || req.headers.get('x-vercel-oidc-token') || process.env.VERCEL_OIDC_TOKEN || '';
  if (!GW_TOKEN) return json({ error: 'AI not available: Vercel AI Gateway is not enabled for this project' }, 503);
  let body; try { body = await req.json(); } catch (e) { return json({ error: 'bad json' }, 400); }
  let messages = (Array.isArray(body.messages) ? body.messages : []).slice(-12)
    .map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content).slice(0, 8000) }));
  if (!messages.length) return json({ error: 'no messages' }, 400);
  const origin = new URL(req.url).origin;
  const sources = [];
  const addSource = (title, url) => { if (!sources.some(s => s.url === url)) sources.push({ title, url }); };
  try {
    for (let round = 0; round < 5; round++) {
      const res = await claude({ model: MODEL, max_tokens: 700, system: SYSTEM, tools: TOOLS, messages });
      const uses = res.content.filter(b => b.type === 'tool_use');
      if (!uses.length) return json({ text: res.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim(), sources });
      messages.push({ role: 'assistant', content: res.content });
      const results = [];
      for (const u of uses) {
        let out;
        try {
          if (u.name === 'pubchem_lookup') { out = await pubchem(String(u.input.query || '')); if (out.found) addSource(`PubChem · ${out.title} (CID ${out.cid})`, out.url); }
          else if (u.name === 'lab_data') { out = await labData(origin); if (out.found) addSource('ChemPulse lab data', origin + '/chem-dashboard/ChemPulseDashboard.html'); }
          else if (u.name === 'calc_dilution') out = dilution(u.input);
          else out = { error: 'unknown tool' };
        } catch (e) { out = { error: String(e.message || e).slice(0, 200) }; }
        results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(out) });
      }
      messages.push({ role: 'user', content: results });
    }
    return json({ text: 'Sorry, I could not finish that answer.', sources });
  } catch (e) {
    return json({ error: (e && e.message ? e.message : 'upstream error').slice(0, 300) }, e && e.status === 429 ? 429 : 502);
  }
}
