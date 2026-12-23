// ChemPulse AI (Dr. Nova) on Cloudflare Pages: free Workers AI (no card, daily free allowance).
// Needs a Workers AI binding named AI (Pages project > Settings > Bindings > Workers AI).
// Optional env var AI_MODEL to pick another Workers AI text model.
const DEFAULT_MODEL = '@cf/google/gemma-4-26b-a4b-it';   // fast, clean Arabic; GLM was slower and garbled Arabic
const FALLBACK_MODEL = '@cf/zai-org/glm-4.7-flash';
const SYSTEM = `You are Dr. Nova, the ChemPulse AI chemist for laboratory and refinery staff.
Ground every factual answer in the tools. You MUST call pubchem_lookup before stating any hazard, property or value of a named chemical, and you may only write "according to PubChem" after pubchem_lookup returned data in this conversation:
- Any question about a specific chemical's identity, formula, molar mass or hazards: call pubchem_lookup first and base the answer on what it returns. Say "according to PubChem".
- Any question about instruments, calibration dates, service, departments or lab status: call lab_data and answer only from it.
- Dilutions: call calc_dilution.
If a tool returns nothing useful, say so plainly and point to the supplier SDS; never invent values, limits or readings.
Answer in the language of the question in 1 to 3 short sentences (under 60 words), plain text, no lists, no markdown (it is read aloud). Arabic answers in clear Modern Standard Arabic.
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


const OA_TOOLS = TOOLS.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }));
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// Workers AI returns either OpenAI-style choices[] or {response, tool_calls}
function readOut(r) {
  const m = r && r.choices && r.choices[0] && r.choices[0].message;
  if (m) return { text: (m.content || '').trim(), calls: (m.tool_calls || []).map(c => ({ id: c.id, name: c.function && c.function.name, args: c.function && c.function.arguments })) };
  return { text: String((r && r.response) || '').trim(), calls: ((r && r.tool_calls) || []).map((c, i) => ({ id: c.id || 'call_' + i, name: c.name, args: c.arguments })) };
}
const parseArgs = a => { if (a && typeof a === 'object') return a; try { return JSON.parse(a || '{}'); } catch (e) { return {}; } };


function ndjson(items) { return new Response(items.map(x => JSON.stringify(x)).join('\n') + '\n', { headers: { ...cors, 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } }); }
// Workers AI streams server-sent events; pass on just the text pieces, one JSON line each
function sseToNdjson(stream, finalLine) {
  const dec = new TextDecoder(), enc = new TextEncoder(); let buf = '';
  return new ReadableStream({
    async start(ctl) {
      const rd = stream.getReader();
      try {
        for (;;) {
          const { value, done } = await rd.read(); if (done) break;
          buf += dec.decode(value, { stream: true });
          let k; while ((k = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, k).trim(); buf = buf.slice(k + 1);
            if (!line.startsWith('data:')) continue;
            const d = line.slice(5).trim(); if (!d || d === '[DONE]') continue;
            try { const j = JSON.parse(d); const t = j.response ?? (j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content) ?? '';
              if (t) ctl.enqueue(enc.encode(JSON.stringify({ t }) + '\n')); } catch (e) {}
          }
        }
      } catch (e) { ctl.enqueue(enc.encode(JSON.stringify({ error: String(e.message || e) }) + '\n')); }
      ctl.enqueue(enc.encode(JSON.stringify(finalLine()) + '\n')); ctl.close();
    }
  });
}

export function onRequestOptions() { return new Response(null, { status: 204, headers: cors }); }
export async function onRequestPost({ request, env }) {
  if (!env.AI) return json({ error: 'AI not available: add a Workers AI binding named AI to this Pages project, then redeploy' }, 503);
  let body; try { body = await request.json(); } catch (e) { return json({ error: 'bad json' }, 400); }
  const convo = (Array.isArray(body.messages) ? body.messages : []).slice(-10)
    .map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content).slice(0, 4000) }));
  if (!convo.length) return json({ error: 'no messages' }, 400);
  const origin = new URL(request.url).origin;
  const sources = [];
  const addSource = (title, url) => { if (!sources.some(s => s.url === url)) sources.push({ title, url }); };
  const model = (body._test && body._model) || env.AI_MODEL || DEFAULT_MODEL;
  const NOTHINK = { chat_template_kwargs: { enable_thinking: false } };   // answer straight away, no hidden reasoning
  const messages = [{ role: 'system', content: SYSTEM }, ...convo];
  const T0 = Date.now(), timing = [];
  const tools = async (calls) => {
    messages.push({ role: 'assistant', content: '', tool_calls: calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: typeof c.args === 'string' ? c.args : JSON.stringify(c.args || {}) } })) });
    await Promise.all(calls.map(async (c) => {
      const input = parseArgs(c.args); let r; const t2 = Date.now();
      try {
        if (c.name === 'pubchem_lookup') { r = await pubchem(String(input.query || '')); if (r.found) addSource(`PubChem · ${r.title} (CID ${r.cid})`, r.url); }
        else if (c.name === 'lab_data') { r = await labData(origin); if (r.found) addSource('ChemPulse lab data', origin + '/chem-dashboard/ChemPulseDashboard.html'); }
        else if (c.name === 'calc_dilution') r = dilution(input);
        else r = { error: 'unknown tool' };
      } catch (e) { r = { error: String(e.message || e).slice(0, 200) }; }
      timing.push(c.name + ':' + (Date.now() - t2));
      messages.push({ role: 'tool', tool_call_id: c.id, name: c.name, content: JSON.stringify(r) });
    }));
  };
  try {
    // 1) one quick call that either answers directly or asks for tools
    const t1 = Date.now();
    const first = readOut(await env.AI.run(model, { messages, tools: OA_TOOLS, max_tokens: 350, ...NOTHINK }));
    timing.push('ai0:' + (Date.now() - t1));
    if (!first.calls.length) {
      const text = first.text || 'Sorry, no answer.';
      return body.stream ? ndjson([{ t: text }, { done: true, sources, timing }]) : json({ text, sources, model, ms: Date.now() - T0, timing });
    }
    // 2) run the tools (in parallel), then 3) the final answer without tools, streamed when asked
    await tools(first.calls);
    if (body.stream) {
      const up = await env.AI.run(model, { messages, max_tokens: 350, stream: true, ...NOTHINK });
      return new Response(sseToNdjson(up, () => ({ done: true, sources, timing: [...timing, 'total:' + (Date.now() - T0)] })), { headers: { ...cors, 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } });
    }
    const t3 = Date.now();
    const fin = readOut(await env.AI.run(model, { messages, max_tokens: 350, ...NOTHINK }));
    timing.push('ai1:' + (Date.now() - t3));
    return json({ text: fin.text || 'Sorry, I could not finish that answer.', sources, model, ms: Date.now() - T0, timing });
  } catch (e) {
    // fallback: plain answer without tools from a second model
    try {
      const res = await env.AI.run(FALLBACK_MODEL, { messages: [{ role: 'system', content: SYSTEM.replace(/Ground every[\s\S]*?Dilutions: call calc_dilution\.\n/, 'If unsure of a value, say so and point to the supplier SDS.\n') }, ...convo], max_tokens: 500 });
      const out = readOut(res);
      if (out.text) return json({ text: out.text, sources, model: FALLBACK_MODEL });
    } catch (e2) {}
    return json({ error: (e && e.message ? e.message : 'upstream error').slice(0, 300) }, 502);
  }
}
