// ChemPulse core: connects the Stitch screens to real services.
// Camera, voice, PubChem, Claude AI, shared chat, server PIN check, telemetry feed, activity log.
(() => {
'use strict';
const $ = (id) => document.getElementById(id);
const PAGE = (() => { const f = location.pathname.split('/').pop();
  return { 'ChemPulseDashboard.html': 'dashboard', 'ChemPulseCommandHub.html': 'hub', 'ChemPulseClinicalHub.html': 'clinical', 'ChemPulseMatrix.html': 'matrix' }[f] || 'scanner'; })();
// Stitch's own file layout (pages link to each other with these paths)
const PATHS = { scanner: '../scanner-main/ChemPulseScanner.html', hub: '../chem-command-hub/ChemPulseCommandHub.html', dashboard: '../chem-dashboard/ChemPulseDashboard.html',
  clinical: '../chem-dashboard-clinical/ChemPulseClinicalHub.html', matrix: '../chem-matrix/ChemPulseMatrix.html' };
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};
// saved values override the defaults only when they are not empty (an empty box keeps the built-in connection)
const CFG = Object.assign({}, window.CP_CONFIG || {}, Object.fromEntries(Object.entries(ls.get('cp-settings', {})).filter(([k, v]) => v !== '' && v != null && !/netlify/i.test(String(v)))));
const SP = {                                     // read-only view of what the Stitch page shows (no hooks into its code)
  get activeReagent() { const c = document.querySelector('.reagent-chip.bg-light-primary'); return c ? c.dataset.reagent : 'h2so4'; },
  get activeTarget() { const t = document.querySelector('.target-tab[aria-selected="true"]'); return t ? t.dataset.targetKey : 'h2so4'; },
  get isArabic() { return document.documentElement.lang === 'ar' || document.documentElement.dir === 'rtl'; }
};
const KNOWN_CID = { h2so4: 1118, ch3cooh: 176, naoh: 14798, hcl: 313, ch3oh: 887, ag2so4: 159865, kmno4: 516875, ch3coch3: 180 };
const KNOWN_Q = { h2so4: 'sulfuric acid', ch3cooh: 'acetic acid', naoh: 'sodium hydroxide', hcl: 'hydrochloric acid', ch3oh: 'methanol', ag2so4: 'silver sulfate', kmno4: 'potassium permanganate', ch3coch3: 'acetone' };

// ---------- backends ----------
const env = { ai: null, aiMode: 'none', tts: null, dict: null, db: null, chatMode: 'none', server: false, pubchem: 'unknown' };

async function detectBackends() {
  for (let i = 0; i < 20 && !(window.claude && window.claude.use); i++) await new Promise(r => setTimeout(r, 100));
  if (window.claude && window.claude.use) {           // running inside claude.ai (preview)
    const [ai, tts, dict, db] = await Promise.all(['sample', 'tts', 'dictation', 'db'].map(n => window.claude.use(n).catch(() => null)));
    if (ai) { env.ai = ai; env.aiMode = 'claude'; }
    env.tts = tts; env.dict = dict;
    if (db) { env.db = db; env.chatMode = 'db'; }
    env.pubchem = 'blocked';                          // preview frame cannot reach other sites
  } else if (location.protocol === 'https:' || location.hostname === 'localhost') {
    const probe = async (u) => { if (!u) return false; try { const r = await fetch(u, { method: 'OPTIONS' }); return r.ok || r.status === 204; } catch (e) { return false; } };
    const [a, c] = await Promise.all([probe(CFG.aiEndpoint), probe(CFG.chatEndpoint)]);
    if (a) env.aiMode = 'server';
    if (c) env.chatMode = 'server';
    env.server = a || c;
  }
}

// ---------- activity log (shared by all pages) ----------
function logAdd(action, kind = 'event', chem = '') {
  const l = ls.get('cp-log', []);
  l.unshift({ t: new Date().toISOString(), who: CFG.benchName, kind, chem, action });
  ls.set('cp-log', l.slice(0, 500));
}
const logGet = () => ls.get('cp-log', []);
function hhmm(iso) { const d = new Date(iso); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }

// ---------- speech out ----------
// In conversation mode the mic stays open, so answers are spoken with the browser voice
// (Claude's voice cannot play while dictation is listening). Talking over it stops it.
let speaking = false, spokenText = '', echoUntil = 0;
function speakBrowser(text, arabic, onStart) {
  if (!('speechSynthesis' in window)) return false;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(String(text));
  u.lang = arabic ? 'ar-SA' : 'en-US';
  u.rate = 1.05;
  spokenText = String(text); speaking = true;
  u.onstart = () => { onStart && onStart(); };
  u.onend = u.onerror = () => { speaking = false; echoUntil = Date.now() + 2000; };
  speechSynthesis.speak(u);
  return true;
}
// Which voice works on this device during a conversation: 'browser' (mic stays open, you can talk over it)
// or 'claude' (Claude voice: the mic pauses while it speaks, then reopens; tap the mic to interrupt).
try { localStorage.removeItem('cp-convo-voice'); } catch (e) {}
// On phones the speaker stays silent while the microphone records, so during a conversation the mic
// pauses while ChemPulse talks, then reopens. Tap the mic while it talks to interrupt.
// Phones (iPhone Safari especially) only allow speech that was first started by a tap.
// The first tap anywhere on the page plays an empty utterance so later answers can be spoken.
let voiceUnlocked = false;
// iPhone only lets a page speak once speech has been started from a tap, and it ignores an utterance
// that is just a space. So every tap (while nothing is being said) plays one real, silent, very short word.
function unlockVoice() {
  if (!('speechSynthesis' in window) || speechSynthesis.speaking || speechSynthesis.pending) return;
  try { const u = new SpeechSynthesisUtterance('ok'); u.volume = 0; u.rate = 2; u.lang = 'en-US'; speechSynthesis.speak(u); voiceUnlocked = true; } catch (e) {}
}
['pointerdown', 'touchend', 'keydown'].forEach(ev => document.addEventListener(ev, unlockVoice, { capture: true, passive: true }));
function pickVoice(arabic) {
  try {
    const vs = speechSynthesis.getVoices() || [];
    const want = arabic ? /^ar/i : /^en/i;
    const mine = vs.filter(v => want.test(v.lang));
    // prefer the natural-sounding voices the phone offers (Enhanced / Premium / Siri / Neural), then any local one
    const good = /premium|enhanced|siri|neural|natural|wavenet|online/i;
    return mine.find(v => good.test(v.name) && v.localService) || mine.find(v => good.test(v.name)) || mine.find(v => v.localService) || mine[0] || null;
  } catch (e) { return null; }
}
if ('speechSynthesis' in window) { try { speechSynthesis.getVoices(); speechSynthesis.onvoiceschanged = () => {}; } catch (e) {} }
let lastVoiceErr = '';
function sayBrowser(text, arabic) {
  // iPhone drops an utterance started right after cancel(), drops ones that are garbage-collected,
  // and stalls on long text. So: cancel only if busy, wait a moment, keep a reference, speak sentence by sentence.
  return (async () => {
    if (!('speechSynthesis' in window)) return 'no-voice';
    if (speechSynthesis.speaking || speechSynthesis.pending) { speechSynthesis.cancel(); await new Promise(r => setTimeout(r, 250)); }
    const parts = String(text).replace(/\s+/g, ' ').match(/[^.!?؟。\n]+[.!?؟。]?/g) || [String(text)];
    for (const part of parts) {
      const t = part.trim(); if (!t) continue;
      const r = await new Promise((res) => {
        const u = new SpeechSynthesisUtterance(t); u.lang = arabic ? 'ar-SA' : 'en-US';
        u.rate = 1.05;   // same voice settings as the Stitch design (device default voice)
        // no u.voice: on iPhone a chosen voice object can hang silently; the language alone picks the phone's voice (as Stitch does)
        window.__cpUtter = u;   // keep alive until it ends
        let started = false;
        const cap = setTimeout(() => res(started ? 'ok' : 'timeout'), Math.min(30000, 5000 + t.length * 120));
        u.onstart = () => { started = true; };
        u.onend = () => { clearTimeout(cap); res('ok'); };
        u.onerror = (e) => { clearTimeout(cap); res(e.error === 'interrupted' || e.error === 'canceled' ? 'stopped' : 'err:' + (e.error || '')); };
        speechSynthesis.speak(u);
        setTimeout(() => { if (speechSynthesis.paused) speechSynthesis.resume(); }, 300);
      });
      if (r !== 'ok') return r;
    }
    return 'ok';
  })();
}
// ---------- in-app natural voice (Piper neural voices, stored on the device) ----------
// Downloaded once (Arabic ~63 MB, English ~63 MB) and kept in the browser's private storage,
// then spoken offline with no account. Files come through this site's /voices/ path.
const NV = { on: ls.get('cp-natural-voice', false) && !/iPhone|iPad|iPod/.test(navigator.userAgent), mod: null, audio: null, stop: false, pre: new Map(),
  ids: { ar: 'ar_JO-kareem-medium', en: 'en_US-hfc_female-medium' } };
const HF_VOICES = 'https://huggingface.co/diffusionstudio/piper-voices/resolve/main/';
(function routeVoiceFiles() {
  const of = window.fetch.bind(window);
  window.fetch = (u, o) => { const url = (u && u.url) || String(u);
    return url.startsWith(HF_VOICES) ? of('/voices/' + url.slice(HF_VOICES.length), o) : of(u, o); };
})();
async function nvLib() { if (!NV.mod) NV.mod = await import('https://cdn.jsdelivr.net/npm/@diffusionstudio/vits-web@1.0.3/+esm'); return NV.mod; }
async function nvStored() { try { return await (await nvLib()).stored(); } catch (e) { return []; } }
async function nvDownload(onPct) {
  const tts = await nvLib(); const ids = [NV.ids.ar, NV.ids.en];
  for (let i = 0; i < ids.length; i++) {
    await tts.download(ids[i], (p) => { if (p.total && /\.onnx$/.test(p.url)) onPct && onPct(Math.round((i * 100 + p.loaded * 100 / p.total) / ids.length)); });
  }
  onPct && onPct(100);
}
function nvPlay(blob) {
  return new Promise((res) => {
    const a = NV.audio || (NV.audio = new Audio());
    const url = URL.createObjectURL(blob);
    const done = (r) => { a.onended = a.onerror = null; URL.revokeObjectURL(url); res(r); };
    a.onended = () => done('ok'); a.onerror = () => done('err:audio');
    a.src = url; a.play().catch(e => done('err:' + (e && e.name || 'play')));
  });
}
// start making a sentence's sound early (while the previous one is still playing)
function nvPrefetch(text, arabic) {
  if (!NV.on || !NV.mod) return; const id = arabic ? NV.ids.ar : NV.ids.en, t = String(text).trim(); if (!t) return;
  const k = id + '|' + t; if (!NV.pre.has(k)) NV.pre.set(k, NV.mod.predict({ text: t, voiceId: id }));
}
async function sayNatural(text, arabic) {
  const tts = await nvLib(); NV.stop = false;
  const id = arabic ? NV.ids.ar : NV.ids.en;
  const parts = (String(text).replace(/\s+/g, ' ').match(/[^.!?؟\n]+[.!?؟]?/g) || [String(text)]).map(x => x.trim()).filter(Boolean);
  const make = (t) => { const k = id + '|' + t, p = NV.pre.get(k); if (p) { NV.pre.delete(k); return p; } return tts.predict({ text: t, voiceId: id }); };
  let next = parts.length ? make(parts[0]) : null;   // make the next sentence while this one plays
  for (let i = 0; i < parts.length; i++) {
    const wav = await Promise.race([next, new Promise((_, rej) => setTimeout(() => rej(new Error('too slow on this phone')), 9000))]);
    if (NV.stop) return 'stopped';
    next = i + 1 < parts.length ? make(parts[i + 1]) : null;
    const r = await nvPlay(wav); if (NV.stop) return 'stopped'; if (r !== 'ok') return r;
  }
  return 'ok';
}
// a silent sound on the first tap lets the phone play later answers on the same audio player
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
['pointerdown', 'touchend'].forEach(ev => document.addEventListener(ev, () => {
  if (NV.audio) return; NV.audio = new Audio(SILENT_WAV); NV.audio.play().catch(() => {});
}, { capture: true, passive: true }));
async function sayAny(text, arabic) {
  if (env.tts) {
    // keep trying Claude's voice (the better one) for up to ~8 s before using the device voice
    for (let i = 0; i < 16; i++) {
      try { await env.tts.speak(String(text).slice(0, 2000), { language: arabic ? 'ar' : 'en' }); lastVoiceErr = ''; return 'ok'; }
      catch (e) {
        const c = (e && e.code) || 'error';
        if (c === 'busy' || c === 'rate_limited') { lastVoiceErr = 'Claude voice: ' + c; await new Promise(r => setTimeout(r, 500)); continue; }
        if (c === 'viewer_stopped' || c === 'stopped') return 'stopped';
        lastVoiceErr = 'Claude voice: ' + c; break;           // fall through to the device voice
      }
    }
  }
  if (NV.on) {
    try { const r = await sayNatural(text, arabic); if (r === 'ok' || r === 'stopped') { lastVoiceErr = ''; return r; } lastVoiceErr = 'in-app voice: ' + r; }
    catch (e) { lastVoiceErr = 'in-app voice: ' + String(e && e.message || e).slice(0, 60); NV.failed = true; }
    if (NV.failed) NV.on = false;   // fall back to the phone voice for the rest of this visit
  }
  let r = await sayBrowser(text, arabic);
  if (r !== 'ok' && r !== 'no-voice' && r !== 'stopped') { await new Promise(x => setTimeout(x, 500)); r = await sayBrowser(text, arabic); }   // one retry
  if (r !== 'ok') lastVoiceErr = (lastVoiceErr ? lastVoiceErr + ' · ' : '') + 'device voice: ' + r;
  return r;
}
async function pauseMic() {
  if (env.dict) {
    if (st.listening) await env.dict.stop().catch(() => {});
    // Claude's voice refuses to play until dictation has fully released the mic
    for (let i = 0; i < 20 && st.listening; i++) await new Promise(r => setTimeout(r, 100));
    await new Promise(r => setTimeout(r, 250));
    return;
  }
  // iPhone keeps the audio in "recording" mode until speech recognition has fully ended,
  // and any sound played before that is silent. Wait for the recogniser to end, then a little more.
  if (rec) { try { rec.abort(); } catch (e) {} }
  for (let i = 0; i < 20 && st.listening; i++) await new Promise(r => setTimeout(r, 50));
  return new Promise(r => setTimeout(r, 450));
}
function resumeMic() {
  st.pausedForSpeech = false;
  if (!st.convo) return;
  const ok = () => { st.needTap = false; heading(isAr() ? 'محادثة مستمرة · تكلّم' : 'Conversation on · speak'); micUi(); };
  const fail = () => { st.needTap = true; heading(isAr() ? 'اضغط الميكروفون لتكمل' : 'Tap the mic to keep talking'); micUi(); };
  if (env.dict) env.dict.start().then(ok, fail); else { startRec(); ok(); }
}
async function speakInConvo(text, arabic) {
  st.pausedForSpeech = true; speaking = true; spokenText = String(text);
  heading(isAr() ? 'يتكلم… اضغط الميكروفون للمقاطعة' : 'Speaking… tap the mic to interrupt'); micUi();
  await pauseMic();
  const r = await sayAny(text, arabic);
  speaking = false; echoUntil = Date.now() + 1500;
  if (r !== 'ok' && r !== 'stopped' && $('cp-thread')) { st.history.push({ role: 'sys', text: 'No sound: ' + lastVoiceErr }); renderThread(); }
  if (st.pausedForSpeech) resumeMic();               // not interrupted by a tap
}
function speak(text, arabic) {
  if (arabic === undefined) arabic = /[\u0600-\u06FF]/.test(text);
  if (st.convo) { speakInConvo(text, arabic); return true; }
  if (env.tts || NV.on) {
    speaking = true; spokenText = String(text);
    sayAny(text, arabic).finally(() => { speaking = false; echoUntil = Date.now() + 2000; });
    return true;
  }
  return false;   // Stitch's own device-voice code speaks instead
}
// speaks an answer sentence by sentence while it is still arriving
let curSpeaker = null;
function makeSpeaker() {
  const sp = { n: 0, stopped: false, started: false, chain: Promise.resolve() };
  sp.push = (t) => {
    t = String(t || '').trim(); if (!t || sp.stopped) return; sp.n++;
    const ar = /[\u0600-\u06FF]/.test(t); nvPrefetch(t, ar);
    speaking = true; spokenText = (spokenText + ' ' + t).trim();
    sp.chain = sp.chain.then(async () => {
      if (sp.stopped) return;
      if (!sp.started) { sp.started = true; if (st.convo) { st.pausedForSpeech = true; heading(isAr() ? 'يتكلم… اضغط الميكروفون للمقاطعة' : 'Speaking… tap the mic to interrupt'); micUi(); await pauseMic(); } }
      if (sp.stopped) return;
      const r = await sayAny(t, ar); if (r === 'stopped') sp.stopped = true;
      else if (r !== 'ok' && $('cp-thread') && !sp.warned) { sp.warned = true; st.history.push({ role: 'sys', text: 'No sound: ' + (lastVoiceErr || r) }); renderThread(); }
    });
  };
  sp.end = () => sp.chain.then(() => {
    if (curSpeaker === sp) curSpeaker = null;
    speaking = false; echoUntil = Date.now() + 1500;
    if (st.convo && st.pausedForSpeech && !sp.stopped) resumeMic();
  });
  curSpeaker = sp; return sp;
}
function stopSpeaking() {
  if (curSpeaker) curSpeaker.stopped = true;
  try { env.tts && env.tts.stop(); } catch (e) {}
  NV.stop = true; try { NV.audio && NV.audio.pause(); } catch (e) {}
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  speaking = false; spokenText = '';
}

// ---------- AI ----------
const aiReady = () => env.aiMode !== 'none';
let lastSources = [];
async function aiCall(messages, onText, tools, signal, onSentence) {
  lastSources = [];
  if (env.aiMode === 'claude') {
    const r = await env.ai(messages, { modelTier: 'default', cache: false, tools, signal, onText: ({ text }) => onText && onText(text) });
    return r.text;
  }
  if (env.aiMode === 'server') {
    const r = await fetch(CFG.aiEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages, stream: true }), signal });
    if (r.ok && /ndjson/.test(r.headers.get('content-type') || '') && r.body) {
      const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '', full = '', pend = '';
      const flush = (all) => {   // hand on whole sentences (a full stop, ? or ! followed by a space)
        let k; while ((k = pend.search(/[.!?؟\n](?=\s)/)) >= 0) { const sen = pend.slice(0, k + 1); pend = pend.slice(k + 1).replace(/^\s+/, ''); onSentence && onSentence(sen); }
        if (all && pend.trim()) { onSentence && onSentence(pend); pend = ''; }
      };
      for (;;) {
        const { value, done } = await rd.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let k; while ((k = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, k); buf = buf.slice(k + 1); if (!line.trim()) continue;
          let j; try { j = JSON.parse(line); } catch (e) { continue; }
          if (j.t) { full += j.t; pend += j.t; onText && onText(full); flush(false); }
          if (j.done) lastSources = Array.isArray(j.sources) ? j.sources : [];
          if (j.error && !full) throw { code: 'server', message: j.error };
        }
      }
      flush(true); return full.trim();
    }
    if (r.status === 429) throw { code: 'rate_limited' };
    if (!r.ok) { let m = ''; try { m = (await r.json()).error || ''; } catch (e) {} throw { code: 'server', message: m || ('AI server ' + r.status) }; }
    const j = await r.json(); lastSources = Array.isArray(j.sources) ? j.sources : []; onText && onText(j.text); return j.text;
  }
  throw { code: 'none' };
}
const CHEMIST_RULES = `You are ChemPulse, an AI chemist assistant at the bench in a chemical/petroleum laboratory (ASTM/UOP methods, GC, aromatics, naphtha, LPG). The user may wear gloves and listen instead of reading.
Rules: answer in the language of the question (Arabic or English); 2 to 5 short sentences, plain text, no markdown. For hazards, PPE, first aid and spills of the selected chemical use only the data given; if missing, say which SDS section to check. For dilution numbers call calc_dilution when available and say: add concentrate slowly to water. Ground facts in the tools: for a named chemical call pubchem_lookup and say "according to PubChem"; for instruments, calibration or lab status call lab_data. Never invent standard limits, SDS values or telemetry. Refuse procedures that create dangerous mixtures, toxic gases or uncontrolled reactions. In an emergency, first line: eyewash/shower or alarm, call emergency services and the supervisor.`;

// ---------- PubChem (live linked data) ----------
async function pcFetch(path) {
  const direct = CFG.pubchemBase + path;
  if (env.pubchem !== 'blocked') {
    try { const r = await fetch(direct); if (r.ok) { env.pubchem = 'direct'; return r.json(); } if (r.status === 404) throw { code: 'not_found' }; } catch (e) { if (e && e.code === 'not_found') throw e; }
  }
  if (CFG.pubchemProxy && env.server) {
    const r = await fetch(CFG.pubchemProxy + '?path=' + encodeURIComponent(path));
    if (r.ok) { env.pubchem = 'proxy'; return r.json(); }
    if (r.status === 404) throw { code: 'not_found' };
  }
  throw { code: 'unreachable' };
}
function parseGHS(view) {
  const out = { signal: '', h: [], pictos: [] };
  const walk = (sec) => {
    (sec.Information || []).forEach(inf => {
      const strs = (inf.Value && inf.Value.StringWithMarkup) || [];
      if (/^Signal$/i.test(inf.Name) && !out.signal) out.signal = (strs[0] && strs[0].String) || '';
      if (/Hazard Statements/i.test(inf.Name) && !out.h.length) out.h = strs.map(x => x.String).filter(Boolean);
      if (/Pictogram/i.test(inf.Name) && !out.pictos.length) strs.forEach(x => (x.Markup || []).forEach(m => m.Extra && out.pictos.push(m.Extra)));
    });
    (sec.Section || []).forEach(walk);
  };
  ((view && view.Record && view.Record.Section) || []).forEach(walk);
  return out;
}
async function pubchemLookup(query, cidHint) {
  const key = 'cp-pc-' + (cidHint || query).toString().toLowerCase();
  const cached = ls.get(key, null);
  if (cached && Date.now() - cached.at < 30 * 864e5) return cached;
  let cid = cidHint;
  if (!cid) {
    const j = await pcFetch('/rest/pug/compound/name/' + encodeURIComponent(query) + '/cids/JSON');
    cid = j.IdentifierList && j.IdentifierList.CID && j.IdentifierList.CID[0];
    if (!cid) throw { code: 'not_found' };
  }
  const p = await pcFetch(`/rest/pug/compound/cid/${cid}/property/Title,MolecularFormula,MolecularWeight,IUPACName/JSON`);
  const prop = p.PropertyTable.Properties[0];
  let ghs = { signal: '', h: [], pictos: [] };
  try { ghs = parseGHS(await pcFetch(`/rest/pug_view/data/compound/${cid}/JSON?heading=GHS+Classification`)); } catch (e) {}
  const data = { at: Date.now(), cid, title: prop.Title, formula: prop.MolecularFormula, mw: prop.MolecularWeight, iupac: prop.IUPACName, ...ghs,
    url: `${CFG.pubchemBase}/compound/${cid}`, lcss: `${CFG.pubchemBase}/compound/${cid}#section=Safety-and-Hazards` };
  ls.set(key, data);
  return data;
}
const pcMsg = () => env.pubchem === 'blocked'
  ? 'Live PubChem data loads in the deployed app (this preview cannot reach other sites).'
  : 'PubChem could not be reached. Check the connection.';

// ---------- shared Lab Ops chat ----------
const chatReady = () => env.chatMode !== 'none';
let chatSeen = new Set();
async function chatSend(text) {
  const msg = { t: Date.now(), who: CFG.benchName, text: String(text).slice(0, 1000) };
  logAdd('Chat: ' + msg.text.slice(0, 60), 'chat');
  if (env.chatMode === 'db') {
    await env.db.doc('chat/m' + msg.t + Math.random().toString(36).slice(2, 6)).set(msg).catch(() => chatError());
  } else if (env.chatMode === 'server') {
    const r = await fetch(CFG.chatEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(msg) }).catch(() => null);
    if (!r || !r.ok) return chatError();
    chatPoll();
  }
}
function chatError() { SP.appendChatMessage && SP.appendChatMessage('ChemPulse', 'Message not sent. Check the connection and try again.', false); }
function chatRender(list) {
  list.sort((a, b) => a.t - b.t).forEach(m => {
    const id = m.t + '|' + m.who;
    if (chatSeen.has(id)) return; chatSeen.add(id);
    SP.appendChatMessage(m.who || 'Unknown', m.text || '', m.who === CFG.benchName);
  });
}
async function chatPoll() {
  try { const r = await fetch(CFG.chatEndpoint); if (r.ok) chatRender((await r.json()).messages || []); } catch (e) {}
}
function chatStart() {
  const th = $('admin-chat-thread'); if (!th || !SP.appendChatMessage) return;
  const header = th.closest('article');
  const online = header && header.querySelector('[role=status] span:last-child');
  if (!chatReady()) {
    const sub = header && header.querySelector('header p');
    if (sub) sub.textContent += ' · Demo replies (chat server not connected)';
    if (online) online.textContent = 'Demo';
    return;
  }
  th.innerHTML = '';                                   // replace demo thread with the real one
  if (online) online.textContent = 'Live';
  if (env.chatMode === 'db') {
    env.db.collection('chat').orderBy('t').limit(200).onSnapshot(s => chatRender(s.docs.map(d => d.data())), () => {});
  } else { chatPoll(); setInterval(chatPoll, 5000); }
}

// ---------- admin PIN (server-side) ----------
async function verifyPin(pin) {
  if (!pin) return false;
  if (!CFG.pinEndpoint || location.protocol === 'about:' || (window.claude && window.claude.use)) return false;
  try {
    const r = await fetch(CFG.pinEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }) });
    const ok = r.ok && (await r.json()).ok === true;
    logAdd(ok ? 'Admin console unlocked' : 'Admin PIN rejected', 'admin');
    return ok;
  } catch (e) { return false; }
}
function openDeployConsole() { if (/^https:\/\//.test(CFG.deployConsoleUrl)) window.open(CFG.deployConsoleUrl, '_blank', 'noopener'); }

// ---------- UI: bottom nav + settings ----------
function injectNav() {
  const items = [[PATHS.scanner, 'qr_code_scanner', 'Scan', 'scanner'], [PATHS.dashboard, 'dashboard', 'Lab', 'dashboard']];
  const nav = document.createElement('nav');
  nav.className = 'fixed bottom-0 inset-x-0 z-40 bg-light-primary text-light-on-primary border-t border-light-primary-container';
  nav.style.paddingBottom = 'env(safe-area-inset-bottom)';
  nav.innerHTML = `<div class="max-w-xl mx-auto grid grid-cols-3">${items.map(([h, ic, l, p]) =>
    `<a href="${h}" class="flex flex-col items-center justify-center min-h-[56px] gap-0.5 text-[11px] font-semibold ${p === PAGE ? 'text-scan-cyan bg-light-primary-container' : 'opacity-80'}"><span class="material-symbols-outlined text-[22px]">${ic}</span>${l}</a>`).join('')}
    <button type="button" id="cp-nova-btn" class="flex flex-col items-center justify-center min-h-[56px] gap-0.5 text-[11px] font-semibold text-scan-cyan"><span class="material-symbols-outlined text-[22px]">science</span>Dr. Nova</button></div>`;
  document.body.appendChild(nav);
  document.body.style.paddingBottom = 'calc(72px + env(safe-area-inset-bottom))';
  $('cp-nova-btn').onclick = () => openChemist();
}
function openSettings() {
  const fields = [['benchName', 'Bench / user name'], ['telemetryUrl', 'Telemetry JSON URL (DCS / PI proxy)'], ['labopsDocsUrl', 'LabOps docs / SOP URL'],
    ['deployConsoleUrl', 'Deployment console URL'], ['aiEndpoint', 'AI endpoint'], ['chatEndpoint', 'Chat endpoint']];
  const st = [['AI', env.aiMode === 'claude' ? 'Claude (in claude.ai)' : env.aiMode === 'server' ? 'server ' + CFG.aiEndpoint : 'not connected'],
    ['Voice', env.dict ? 'Claude dictation' : (window.SpeechRecognition || window.webkitSpeechRecognition) ? 'Browser speech' : 'not available'],
    ['Voice out', env.tts ? 'Claude voice' + (lastVoiceErr ? ' (' + lastVoiceErr + ')' : '') : 'device voice' + (lastVoiceErr ? ' (' + lastVoiceErr + ')' : '')],
    ['Chat', env.chatMode === 'db' ? 'Claude shared data' : env.chatMode === 'server' ? 'server' : 'demo only'],
    ['PubChem', env.pubchem === 'blocked' ? 'deployed app only' : env.pubchem === 'unknown' ? 'not used yet' : env.pubchem],
    ['Telemetry', CFG.telemetryUrl ? 'connected' : 'simulated values'],
    ['In-app voice', NV.on ? 'on (stored on this device)' : 'off (phone voice)']];
  const wrap = document.createElement('div');
  wrap.className = 'fixed inset-0 z-50 bg-black/50 flex items-end justify-center';
  wrap.innerHTML = `<div class="w-full max-w-xl bg-light-surface-container-lowest rounded-t-xl p-gutter-lg max-h-[88vh] overflow-y-auto">
    <div class="flex items-center justify-between mb-gutter-md"><h2 class="font-headline text-headline-md">Connections</h2>
    <button type="button" data-x class="min-h-[44px] min-w-[44px] material-symbols-outlined">close</button></div>
    <div class="grid grid-cols-2 gap-gutter-sm mb-gutter-lg">${st.map(([k, v]) => `<div class="p-gutter-sm rounded bg-light-surface-container-low"><p class="text-label-sm text-light-on-surface-variant">${k}</p><p class="font-mono text-mono-sm">${esc(v)}</p></div>`).join('')}</div>
    ${fields.map(([k, l]) => `<label class="block mb-gutter-md"><span class="text-label-sm text-light-on-surface-variant">${l}</span>
      <input data-k="${k}" value="${esc(CFG[k] || '')}" class="mt-1 w-full min-h-[44px] px-gutter-md rounded border border-light-outline-variant bg-light-surface-container-low font-mono text-[16px]"></label>`).join('')}
    <div class="flex gap-gutter-sm"><button type="button" data-save class="flex-1 min-h-[48px] rounded bg-light-primary text-light-on-primary font-semibold">Save</button>
    <button type="button" data-export class="min-h-[48px] px-gutter-lg rounded border border-light-outline-variant font-semibold">Copy log (CSV)</button></div>
    <div class="mt-gutter-lg p-gutter-md rounded border border-light-outline-variant">
      <p class="font-semibold">Natural voice stored in the app</p>
      <p class="text-body-sm text-light-on-surface-variant mt-1">Arabic (Kareem) and English voices that sound better than the phone voice. One download of about 125 MB (use Wi-Fi), then it works offline.</p>
      <button type="button" data-voice class="mt-gutter-sm w-full min-h-[48px] rounded bg-safe-teal text-white font-semibold"></button>
      <p data-voice-status class="text-body-sm text-light-on-surface-variant mt-1"></p></div>
    <p class="text-body-sm text-light-on-surface-variant mt-gutter-md">Saved on this device. Leave a box empty to use the built-in connection.</p></div>`;
  document.body.appendChild(wrap);
  wrap.querySelector('[data-x]').onclick = () => wrap.remove();
  wrap.onclick = (e) => { if (e.target === wrap) wrap.remove(); };
  wrap.querySelector('[data-save]').onclick = () => {
    const v = ls.get('cp-settings', {});
    wrap.querySelectorAll('input[data-k]').forEach(i => { const t = i.value.trim(); if (t) v[i.dataset.k] = t; else delete v[i.dataset.k]; });
    ls.set('cp-settings', v); location.reload();
  };
  const vb = wrap.querySelector('[data-voice]'), vs = wrap.querySelector('[data-voice-status]');
  const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (IOS) { vb.disabled = true; vb.classList.add('opacity-40'); }
  const vLabel = () => { vb.textContent = IOS ? 'Not available on iPhone (uses the phone voice)' : NV.on ? 'Turn off natural voice' : 'Download and turn on natural voice'; };
  vLabel();
  nvStored().then(list => { vs.textContent = list.length ? 'Stored: ' + list.join(', ') : 'Not downloaded yet'; });
  vb.onclick = async () => {
    if (NV.on) { NV.on = false; ls.set('cp-natural-voice', false); vLabel(); vs.textContent = 'Off. Files stay stored.'; return; }
    vb.disabled = true; vs.textContent = 'Downloading… 0%';
    try {
      await nvDownload(p => { vs.textContent = 'Downloading… ' + p + '%'; });
      NV.on = true; ls.set('cp-natural-voice', true); vs.textContent = 'Ready. Testing…';
      const r = await sayNatural(isAr() ? 'مرحبا، أنا الدكتور نوفا.' : 'Hello, I am Doctor Nova.', isAr());
      vs.textContent = r === 'ok' ? 'On. Dr. Nova now speaks with this voice.' : 'Downloaded, but the phone did not play it (' + r + '). Tap the button again.';
    } catch (e) { vs.textContent = 'Download failed: ' + String(e && e.message || e).slice(0, 80); }
    vb.disabled = false; vLabel();
  };
  wrap.querySelector('[data-export]').onclick = (e) => {
    const rows = [['time', 'who', 'kind', 'chemical', 'action'], ...logGet().map(x => [x.t, x.who, x.kind, x.chem, x.action])];
    const csv = rows.map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    (navigator.clipboard ? navigator.clipboard.writeText(csv) : Promise.reject()).then(() => { e.target.textContent = 'Copied'; }, () => { e.target.textContent = 'Copy failed'; });
  };
}
function toast(text) {
  const t = document.createElement('div');
  t.className = 'fixed left-1/2 -translate-x-1/2 bottom-[88px] z-50 max-w-[90vw] px-gutter-lg py-gutter-sm rounded-full bg-light-inverse-surface text-light-inverse-on-surface text-body-sm shadow-lg';
  t.textContent = text; document.body.appendChild(t); setTimeout(() => t.remove(), 3200);
}

// =====================================================================
// SCANNER PAGE
// =====================================================================
const st = { convo: false, pausedForSpeech: false, needTap: false, stream: null, frozen: false, torch: false, ocr: null, listening: false, hands: false, cid: KNOWN_CID.h2so4, chemLabel: 'Sulfuric acid', dyn: null, history: [], busy: false };
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const isAr = () => !!(SP && SP.isArabic);

function scannerInit() {
  const img = document.querySelector('img[data-cp-photo]') || document.querySelector('#voice-assistant-panel ~ section img, img[alt^="Live laboratory camera feed"]');
  const box = img && img.parentElement;
  // live camera layer over the Stitch photo (photo stays as fallback)
  if (box) {
    const v = document.createElement('video');
    v.id = 'cp-video'; v.muted = true; v.playsInline = true; v.setAttribute('playsinline', '');
    v.className = img.className + ' hidden';
    img.after(v);
    const c = document.createElement('canvas'); c.id = 'cp-frozen'; c.className = img.className + ' hidden'; v.after(c);
    const tap = document.createElement('button');
    tap.type = 'button'; tap.id = 'cp-scan';
    tap.className = 'absolute left-1/2 -translate-x-1/2 top-[38%] z-10 inline-flex items-center gap-gutter-xs min-h-[44px] px-gutter-lg rounded-full bg-scan-cyan text-white font-label text-label-lg shadow-lg';
    tap.innerHTML = '<span class="material-symbols-outlined">photo_camera</span><span id="cp-scan-label">Start camera</span>';
    box.appendChild(tap);
    tap.onclick = () => st.stream ? scan() : startCamera();
  }
  const torch = $('btn-torch'), freeze = $('btn-freeze');
  torch && torch.addEventListener('click', toggleTorch);
  freeze && freeze.addEventListener('click', toggleFreeze);
  hud('Camera off');

  // reagent chips → live PubChem link + log
  document.querySelectorAll('.reagent-chip').forEach(ch => ch.addEventListener('click', () => {
    const k = ch.dataset.reagent; st.dyn = null;
    st.cid = KNOWN_CID[k]; st.chemLabel = KNOWN_Q[k] || k;
    logAdd('Selected ' + st.chemLabel, 'select', st.chemLabel);
  }));
  const sds = $('btn-open-sds');
  sds && sds.addEventListener('click', () => {
    // Stitch opens its MSDS sheet; add the live PubChem safety record link to it
    const url = `${CFG.pubchemBase}/compound/${st.cid}#section=Safety-and-Hazards`;
    const modal = $('scanner-msds-modal');
    if (modal) {
      let a = $('cp-pubchem-link');
      if (!a) {
        a = document.createElement('a'); a.id = 'cp-pubchem-link'; a.target = '_blank'; a.rel = 'noopener';
        a.className = 'mx-gutter-lg mb-gutter-sm inline-flex items-center gap-1 min-h-[44px] font-label text-label-lg text-light-primary underline';
        a.textContent = 'Full safety record on PubChem ↗';
        modal.querySelector('header').after(a);
      }
      a.href = url;
    } else window.open(url, '_blank', 'noopener');
    logAdd('Opened SDS for ' + st.chemLabel, 'sds', st.chemLabel);
  });
  const logBtn = $('btn-log-reagent');
  logBtn && logBtn.addEventListener('click', () => {
    logAdd('Reagent logged: ' + st.chemLabel, 'reagent', st.chemLabel);
    toast('Saved to activity log');
  });

}
function hud(text) { const l = $('cp-scan-label'); if (l && /READ|PUBCHEM/.test(text)) l.textContent = text === 'READING…' ? 'Reading…' : 'PubChem…'; }

async function startCamera() {
  const lbl = $('cp-scan-label');
  try {
    st.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
    const v = $('cp-video'); v.srcObject = st.stream; v.classList.remove('hidden'); await v.play();
    hud('LIVE'); if (lbl) lbl.textContent = 'Scan label';
    logAdd('Camera started', 'camera');
  } catch (e) {
    hud('Camera blocked'); if (lbl) lbl.textContent = 'Camera unavailable';
    toast(window.claude ? 'The camera works in the deployed app, not in this preview.' : 'Camera permission denied or not available.');
  }
}
async function toggleTorch() {
  const tr = st.stream && st.stream.getVideoTracks()[0]; if (!tr) return;
  const caps = tr.getCapabilities ? tr.getCapabilities() : {};
  if (!caps.torch) { toast('This camera has no torch control.'); return; }
  st.torch = !st.torch;
  try { await tr.applyConstraints({ advanced: [{ torch: st.torch }] }); } catch (e) { st.torch = false; }
}
function toggleFreeze() {
  const v = $('cp-video'), c = $('cp-frozen'); if (!st.stream) return;
  st.frozen = !st.frozen;
  if (st.frozen) { c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0); c.classList.remove('hidden'); v.pause(); hud('FROZEN'); }
  else { c.classList.add('hidden'); v.play(); hud('LIVE'); }
}
function frame() {
  const v = $('cp-video'); if (st.frozen) return $('cp-frozen'); if (!v || !v.videoWidth) return null;
  const c = document.createElement('canvas'), W = v.videoWidth, H = v.videoHeight;
  c.width = W * 0.8; c.height = H * 0.6;
  c.getContext('2d').drawImage(v, W * 0.1, H * 0.2, W * 0.8, H * 0.6, 0, 0, c.width, c.height);
  return c;
}
const loadScript = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });

async function scan() {
  if (st.busy) return;
  const f = frame(); if (!f) return;
  st.busy = true; hud('READING…');
  let text = '';
  try {
    if ('BarcodeDetector' in window) {
      try { const codes = await new BarcodeDetector().detect(f); if (codes[0]) text = codes[0].rawValue + ' '; } catch (e) {}
    }
    if (!window.Tesseract) await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js');
    if (!st.ocr) st.ocr = await Tesseract.createWorker('eng');
    text += (await st.ocr.recognize(f)).data.text;
  } catch (e) { st.busy = false; hud('LIVE'); toast('Label reader could not load.'); return; }
  st.busy = false; hud('LIVE');
  const norm = text.toLowerCase().replace(/\s+/g, ' ');
  // 1) known bench reagents  2) CAS number → PubChem  3) longest word → PubChem
  const local = Object.entries(KNOWN_Q).find(([k, q]) => norm.includes(q.split(' ')[0]) && document.querySelector(`.reagent-chip[data-reagent="${k}"]`));
  const cas = (norm.match(/\b\d{2,7}-\d{2}-\d\b/) || [])[0];
  if (local) return confirmMatch({ key: local[0], name: KNOWN_Q[local[0]], sub: 'From label text', how: 'label' });
  if (cas || norm.trim()) {
    const q = cas || (norm.match(/[a-z]{5,}(?: [a-z]{4,})?/g) || []).sort((a, b) => b.length - a.length)[0];
    if (!q) return noMatch();
    hud('PUBCHEM…');
    try { const d = await pubchemLookup(q); hud('LIVE'); return confirmMatch({ pc: d, name: d.title, sub: `${d.formula} · CID ${d.cid} · ${cas ? 'CAS ' + cas : 'label text'}`, how: 'pubchem' }); }
    catch (e) { hud('LIVE'); if (e && e.code === 'unreachable') toast(pcMsg()); return noMatch(); }
  }
  noMatch();
}
function noMatch() {
  SP.speakFeedback && SP.speakFeedback('No match on the label. Move closer, add light, or pick the chemical manually.', false);
  logAdd('Scan: no match', 'scan');
}
function confirmMatch(m) {
  const box = document.createElement('div');
  box.className = 'fixed inset-0 z-50 bg-black/50 flex items-end justify-center';
  box.innerHTML = `<div class="w-full max-w-xl bg-light-surface-container-lowest rounded-t-xl p-gutter-lg">
    <p class="text-label-sm text-light-on-surface-variant">Confirm against the bottle label</p>
    <h3 class="font-headline text-headline-lg mt-1"></h3><p class="font-mono text-mono-sm text-light-on-surface-variant mt-1"></p>
    <div class="flex gap-gutter-sm mt-gutter-lg"><button type="button" data-ok class="flex-1 min-h-[52px] rounded bg-safe-teal text-white font-semibold">Yes, this one</button>
    <button type="button" data-no class="flex-1 min-h-[52px] rounded border border-light-outline-variant font-semibold">No</button></div></div>`;
  box.querySelector('h3').textContent = m.name + '?';
  box.querySelector('p.font-mono').textContent = m.sub;
  document.body.appendChild(box);
  SP.speakFeedback && SP.speakFeedback('Is it ' + m.name + '? Confirm against the label.', false);
  box.querySelector('[data-no]').onclick = () => { box.remove(); logAdd('Scan rejected: ' + m.name, 'scan'); };
  box.querySelector('[data-ok]').onclick = () => {
    box.remove(); logAdd('Scan confirmed: ' + m.name + ' (' + m.how + ')', 'scan', m.name);
    if (m.key) document.querySelector(`.reagent-chip[data-reagent="${m.key}"]`).click();
    else showDynamic(m.pc);
  };
}
// a chemical that is not one of the Stitch bench reagents: fill the same cards from PubChem
function showDynamic(d) {
  st.dyn = d; st.cid = d.cid; st.chemLabel = d.title;
  const sig = d.signal || 'See SDS';
  st.history.push({ role: 'assistant', text: `${d.title} (${d.formula}, ${d.mw} g/mol). ${sig}. ${d.h.slice(0, 4).map(x => x.replace(/\s*\(\d+(\.\d+)?%\)/, '')).join(' ')}`,
    sources: [{ title: `PubChem · ${d.title} (CID ${d.cid})`, url: d.url }] });
  openChemist();
  speak(`${d.title}. ${sig}. Source PubChem.`);
}
async function livePubChem(q, cid) {
  try {
    const d = await pubchemLookup(q, cid);
    const e = $('card-cas-mass');
    if (e && !/PubChem/.test(e.textContent)) e.textContent += ` · PubChem CID ${d.cid} ✓`;
  } catch (e) { /* offline or preview: Stitch values stay */ }
}

// ---------- voice: continuous conversation ----------
// Tap the mic once: it keeps listening. Each pause sends what you said.
// Speak while it is answering and it stops talking and takes your new question.
const SILENCE_MS = 900;
let vbuf = '', vpartial = '', vtimer = null, rec = null;
function voiceInit() {
  // Stitch's "Speak with the AI Chemist" panel has no microphone of its own: tapping it opens Dr. Nova and starts listening
  const panel = $('voice-assistant-panel');
  if (panel) {
    // the round microphone button in the voice panel (restored at the user's request)
    const mic = document.createElement('button');
    mic.type = 'button'; mic.id = 'cp-mic';
    mic.className = 'shrink-0 w-[56px] h-[56px] rounded-full bg-scan-cyan text-white grid place-items-center shadow';
    mic.setAttribute('aria-label', 'Start or stop conversation');
    mic.innerHTML = '<span class="material-symbols-outlined text-[28px]">mic</span>';
    panel.firstElementChild.appendChild(mic);
    mic.onclick = (e) => { e.stopPropagation(); openChemist(); micToggle(); };
    panel.style.cursor = 'pointer';
    panel.addEventListener('click', (e) => { if (e.target.closest('button,a')) return; openChemist(); if (!st.convo) micToggle(); });
  }
  if (env.dict) {
    env.dict.onPartial(({ text }) => heard(text, false));
    env.dict.onFinal(({ text }) => heard(text, true));
    env.dict.onState(({ state, reason }) => {
      st.listening = state === 'listening';
      if (st.listening) st.needTap = false;
      if (!st.listening && st.convo && !st.pausedForSpeech) {   // stopped by the system (page hidden, time limit…)
        flush(); st.convo = false;
        heading(reason === 'viewer_stopped' || reason === 'stopped' ? null : (isAr() ? 'توقف الاستماع · اضغط الميكروفون للمتابعة' : 'Listening paused · tap the mic to continue'));
      }
      micUi();
    });
  }
  if (!env.dict && !SR) document.querySelectorAll('#cp-mic, #cp-sheet-mic').forEach(m => { m.disabled = true; m.classList.add('opacity-40'); });
}
function heading(t) { if (!t) return; const e = $('cp-sheet-status'); if (e) e.textContent = t; }
function transcript(t) { const e = $('cp-sheet-status'); if (e) e.textContent = '“' + t + '”'; }
function micUi() {
  const on = st.convo || st.listening;
  document.querySelectorAll('#cp-mic, #cp-sheet-mic').forEach(m => {
    m.classList.toggle('bg-light-error', on && !st.needTap); m.classList.toggle('bg-hazard-amber', !!st.needTap); m.classList.toggle('animate-pulse', on);
    m.querySelector('span').textContent = on ? 'stop' : 'mic';
  });
}
// words of what we are saying, to tell our own voice (echo) from the user's
const words = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(w => w.length > 2);
function isEcho(text) {
  if (!spokenText || (!speaking && Date.now() > echoUntil)) return false;
  const said = new Set(words(spokenText)), w = words(text);
  if (w.length < 2) return true;                  // a short noise while speaking: ignore
  return w.filter(x => said.has(x)).length / w.length >= 0.6;
}
function heard(text, final) {
  if (!text) return;
  if (isEcho(text)) return;
  if (speaking || aiAbort) { stopSpeaking(); if (aiAbort) { aiAbort.abort(); aiAbort = null; } } // barge-in
  if (final) { vbuf = (vbuf + ' ' + text).trim(); vpartial = ''; } else vpartial = text;
  transcript((vbuf + ' ' + vpartial).trim());
  clearTimeout(vtimer); vtimer = setTimeout(flush, SILENCE_MS);
}
function flush() {
  clearTimeout(vtimer);
  const q = (vbuf + ' ' + vpartial).trim(); vbuf = ''; vpartial = '';
  if (q) route(q);
}
function micToggle() {
  const wasSpeaking = speaking || st.pausedForSpeech || st.needTap;
  stopSpeaking();
  if (st.convo && wasSpeaking && !st.listening) {   // tap = interrupt and listen now
    st.needTap = false;
    if (aiAbort) { aiAbort.abort(); aiAbort = null; }
    resumeMic(); return;
  }
  if (st.convo) {                                  // second tap: end the conversation
    st.convo = false; flush();
    if (env.dict) env.dict.stop().catch(() => {}); else rec && rec.stop();
    heading(isAr() ? 'المحادثة متوقفة' : 'Conversation off'); micUi(); return;
  }
  st.convo = true; micUi();
  heading(isAr() ? 'محادثة مستمرة · تكلّم في أي وقت' : 'Conversation on · speak any time');
  logAdd('Voice conversation started', 'voice');
  if (env.dict) {                                  // must start straight from the click
    env.dict.start().catch(e => { st.convo = false; micUi(); const c = (e && (e.code || e.message)) || 'error';
      toast(c === 'not_granted' ? 'Microphone not allowed. Allow the microphone for Claude in your phone settings.' : 'Microphone could not start (' + c + ').');
      if ($('cp-thread')) { st.history.push({ role: 'sys', text: 'Mic: ' + c }); renderThread(); } });
    return;
  }
  startRec();
}
function startRec() {
  if (!SR || !st.convo) return;
  rec = new SR(); rec.lang = isAr() ? 'ar-OM' : 'en-US'; rec.interimResults = true; rec.continuous = true;
  rec.onstart = () => { st.listening = true; micUi(); };
  rec.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) heard(e.results[i][0].transcript, e.results[i].isFinal); };
  rec.onend = () => { st.listening = false; if (st.convo && !st.pausedForSpeech) setTimeout(startRec, 250); else micUi(); };  // keep the mic open
  rec.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { st.convo = false; micUi(); toast('Microphone not allowed.'); } };
  try { rec.start(); } catch (e) {}
}
const AR = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };
function route(raw) {
  const s = raw.toLowerCase().replace(/[٠-٩]/g, d => AR[d]).trim();
  logAdd('Voice: "' + raw.slice(0, 60) + '"', 'voice');
  if (/^(stop|quiet|اسكت|توقف|كفى)$/.test(s)) { stopSpeaking(); return; }
  const question = /[?؟]|^(what|why|how|can|is|does|which|when|explain)\b|^(ما|ماذا|لماذا|كيف|هل|متى|اشرح)/.test(s) && s.split(/\s+/).length > 3;
  if (!question) {
    const chips = { h2so4: /sulfuric|sulphuric|كبريتيك/, ch3cooh: /acetic|خليك/, naoh: /sodium hydroxide|caustic|هيدروكسيد/ };
    for (const [k, re] of Object.entries(chips)) if (re.test(s)) { document.querySelector(`.reagent-chip[data-reagent="${k}"]`)?.click(); if (s.split(/\s+/).length <= 3) return; }
    const cmd = /scan|امسح|افحص/.test(s) ? 'scan' : /dilut|خفف|تخفيف/.test(s) ? 'dilute' : /\bmix\b|خلط|اخلط/.test(s) ? 'mix' : /safety|hazard|سلامة|سلامه|خطر/.test(s) ? 'safety' : null;
    if (cmd === 'scan') { if (PAGE !== 'scanner') { location.href = PATHS.scanner; return; } return st.stream ? scan() : startCamera(); }
    if (cmd && document.querySelector(`[data-voice-cmd="${cmd}"]`)) { document.querySelector(`[data-voice-cmd="${cmd}"]`).click(); return; }
  }
  chemistAsk(raw);
}
let aiAbort = null;

// ---------- AI chemist (Dr. Nova): one conversation sheet on every screen ----------
function sourceButtonsInit() {
  document.querySelectorAll('[data-ai-db]').forEach(b => b.addEventListener('click', () => {
    const k = SP.activeReagent || SP.activeTarget || 'h2so4';
    const name = st.lastPc ? st.lastPc.title.replace(/^PubChem · /, '').replace(/ \(CID.*$/, '') : (KNOWN_Q[k] || 'sulfuric acid');
    const cid = st.lastPc ? (st.lastPc.url.match(/compound\/(\d+)/) || [])[1] : KNOWN_CID[k];
    const url = { pubchem: cid ? `${CFG.pubchemBase}/compound/${cid}` : `${CFG.pubchemBase}/#query=${encodeURIComponent(name)}`,
      nist: `https://webbook.nist.gov/cgi/cbook.cgi?Name=${encodeURIComponent(name)}&Units=SI`,
      scifinder: 'https://scifinder-n.cas.org/' }[b.dataset.aiDb];
    if (url) window.open(url, '_blank', 'noopener');
  }));
}
function chemistSheetInit() {
  const w = document.createElement('div');
  w.id = 'cp-chemist'; w.hidden = true;
  w.className = 'fixed inset-x-0 bottom-0 z-[45] flex justify-center pointer-events-none';
  w.innerHTML = `<section class="pointer-events-auto w-full max-w-xl bg-light-surface-container-lowest border border-light-outline-variant rounded-t-xl shadow-2xl p-gutter-lg mb-[calc(56px+env(safe-area-inset-bottom))]">
    <div class="flex items-center gap-gutter-sm">
      <span class="w-[40px] h-[40px] rounded-full bg-light-primary text-light-on-primary grid place-items-center material-symbols-outlined">science</span>
      <div class="flex-1 min-w-0"><h2 class="font-title text-title-lg leading-tight">Dr. Nova · AI Chemist</h2><p id="cp-sheet-status" class="text-body-sm text-light-on-surface-variant truncate"></p></div>
      <span id="cp-ai-badge" class="px-gutter-sm py-gutter-xs rounded-full text-label-sm"></span>
      <button type="button" id="cp-sheet-settings" aria-label="Connections" class="min-w-[44px] min-h-[44px] material-symbols-outlined">settings</button>
      <button type="button" id="cp-sheet-close" aria-label="Close" class="min-w-[44px] min-h-[44px] material-symbols-outlined">expand_more</button>
    </div>
    <div id="cp-thread" class="grid gap-gutter-sm mt-gutter-md max-h-[42vh] overflow-y-auto" aria-live="polite"></div>
    <form id="cp-ask" class="flex gap-gutter-sm mt-gutter-md items-center">
      <button type="button" id="cp-sheet-mic" aria-label="Start or stop conversation" class="shrink-0 w-[48px] h-[48px] rounded-full bg-scan-cyan text-white grid place-items-center"><span class="material-symbols-outlined">mic</span></button>
      <input id="cp-q" autocomplete="off" placeholder="Ask Dr. Nova…" class="flex-1 min-w-0 min-h-[44px] px-gutter-md rounded bg-light-surface-container-low border border-light-outline-variant text-[16px]">
      <button class="min-h-[44px] px-gutter-md rounded bg-light-primary text-light-on-primary font-semibold" id="cp-ask-btn">Ask</button></form>
  </section>`;
  document.body.appendChild(w);
  const b = $('cp-ai-badge');
  b.textContent = aiReady() ? 'AI ON' : 'AI OFF';
  b.className += aiReady() ? ' bg-safe-teal-container text-on-safe-teal-container' : ' bg-light-surface-container text-light-on-surface-variant';
  $('cp-sheet-status').textContent = isAr() ? 'اسأل بالعربي أو الإنجليزي' : 'Tap the mic once and keep talking';
  $('cp-sheet-close').onclick = () => { w.hidden = true; };
  $('cp-sheet-settings').onclick = openSettings;
  $('cp-sheet-mic').onclick = micToggle;
  $('cp-ask').onsubmit = (e) => { e.preventDefault(); const q = $('cp-q').value.trim(); if (q) { $('cp-q').value = ''; chemistAsk(q); } };
  renderThread();
}
function openChemist() { const w = $('cp-chemist'); if (w) { w.hidden = false; renderThread(); } }
function renderThread() {
  const th = $('cp-thread'); if (!th) return;
  const intro = { role: 'sys', text: aiReady() ? 'Ask in Arabic or English. Short commands (read safety, dilute, scan) still run instantly without AI.' : 'AI is not reachable right now. Open ⚙ Connections and clear the AI endpoint box, then Save.' };
  th.innerHTML = '';
  [intro, ...st.history].forEach(m => {
    const d = document.createElement('div');
    d.className = m.role === 'user' ? 'justify-self-end max-w-[88%] px-gutter-md py-gutter-sm rounded-md bg-light-primary text-light-on-primary text-body-md whitespace-pre-wrap'
      : m.role === 'assistant' ? 'justify-self-start max-w-[88%] px-gutter-md py-gutter-sm rounded-md bg-light-surface-container-low border border-light-outline-variant text-body-md whitespace-pre-wrap'
      : 'justify-self-center text-center text-body-sm text-light-on-surface-variant';
    d.textContent = m.text;
    if (m.role === 'assistant' && m.sources && m.sources.length) {
      const box = document.createElement('div'); box.className = 'flex flex-wrap gap-1 mt-gutter-xs';
      m.sources.forEach(src => { const a = document.createElement('a'); a.href = src.url; a.target = '_blank'; a.rel = 'noopener';
        a.className = 'inline-flex items-center gap-1 px-gutter-sm py-0.5 rounded-full bg-light-secondary-container text-light-on-secondary-container text-label-sm no-underline';
        a.textContent = '↗ ' + src.title; box.appendChild(a); });
      d.appendChild(box);
    }
    th.appendChild(d);
  });
  th.scrollTop = th.scrollHeight;
}
function currentChemData() {
  if (st.dyn) return { name: st.dyn.title, formula: st.dyn.formula, pubchem_cid: st.dyn.cid, molar_mass: st.dyn.mw, signal: st.dyn.signal, ghs_h: st.dyn.h.slice(0, 8), source: 'PubChem' };
  const k = PAGE === 'dashboard' ? SP.activeTarget : SP.activeReagent;
  const txt = (id) => ($(id) ? $(id).textContent.trim() : undefined);
  return { selected: KNOWN_Q[k] || k, pubchem_cid: KNOWN_CID[k], on_screen: { formula: txt('reticle-formula'), signal: txt('overlay-signal-text'), ghs: txt('drawer-ghs-codes'), protocol: txt('drawer-protocol-detail') },
    note: 'On-screen bench data from the Stitch design; confirm hazards with pubchem_lookup and the supplier SDS' };
}
const DILUTE_TOOL = [{
  name: 'calc_dilution', description: 'Exact C1V1=C2V2 dilution. stock_M: stock molarity, factor: dilution factor (1:10 = 10), final_volume_mL.',
  inputSchema: { type: 'object', properties: { stock_M: { type: 'number' }, factor: { type: 'number' }, final_volume_mL: { type: 'number' } }, required: ['stock_M', 'factor', 'final_volume_mL'] },
  execute: ({ stock_M, factor, final_volume_mL }) => { const v1 = final_volume_mL / factor; return { concentrate_mL: +v1.toFixed(2), water_approx_mL: +(final_volume_mL - v1).toFixed(1), result_M: +(stock_M / factor).toFixed(3) }; }
}];
const GROUND_TOOLS = [
  { name: 'pubchem_lookup', description: 'Live PubChem record for a chemical name or CAS number: CID, formula, molar mass, GHS signal word and hazard statements.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    execute: async ({ query }) => {
      try { const d = await pubchemLookup(String(query || '')); lastSources.push({ title: `PubChem · ${d.title} (CID ${d.cid})`, url: d.url });
        return { cid: d.cid, title: d.title, formula: d.formula, molar_mass: d.mw, signal: d.signal, hazard_statements: d.h.slice(0, 10) }; }
      catch (e) { return { error: e && e.code === 'not_found' ? 'not found in PubChem' : 'PubChem not reachable from this view; use the selected chemical data or say to check the SDS' }; }
    } },
  { name: 'lab_data', description: 'ChemPulse lab data: instruments with next calibration date and days left, recent logs, departments.',
    inputSchema: { type: 'object', properties: {} },
    execute: async () => {
      if (!lab.data) await labLoad();
      const d = lab.data; if (!d) return { error: 'no lab data' };
      lastSources.push({ title: 'ChemPulse lab data', url: PATHS.dashboard });
      return { updated: d.updated || null, instruments: Object.values(d.INSTRUMENTS || {}).map(i => ({ name: i.name, health: i.health, next_calibration: i.nextCalibration || null, days_left: i.nextCalibration ? daysTo(i.nextCalibration) : null, service: i.service, recent_logs: (i.logs || []).slice(0, 3) })),
        departments: Object.values(d.DEPARTMENTS || {}).map(x => ({ area: x.title, [x.m1Label]: x.m1Val, [x.m2Label]: x.m2Val })) };
    } }
];
async function chemistAsk(q) {
  if (!$('cp-thread')) return;
  st.history.push({ role: 'user', text: q });
  if (!aiReady()) { st.history.push({ role: 'sys', text: 'AI not connected. Commands: read safety, dilute, mix, scan.' }); renderThread(); return; }
  const turns = st.history.filter(m => m.role !== 'sys' && m.text).slice(-10).map(m => ({ role: m.role, content: m.text }));
  while (turns.length && turns[0].role !== 'user') turns.shift();
  turns[turns.length - 1].content = `${CHEMIST_RULES}\n\nSelected chemical data: ${JSON.stringify(currentChemData())}\n\nQuestion: ${q}`;
  const m = { role: 'assistant', text: '…' }; st.history.push(m); renderThread();
  openChemist();
  try {
    if (aiAbort) aiAbort.abort();
    const ctl = new AbortController(); aiAbort = ctl; m._ctl = ctl;
    const sp = env.aiMode === 'server' ? makeSpeaker() : null;
    m.text = await aiCall(turns, (t) => { if (aiAbort === ctl) { m.text = t; renderThread(); } }, env.aiMode === 'claude' ? [...GROUND_TOOLS, ...DILUTE_TOOL] : undefined, ctl.signal,
      sp ? (sen) => { if (aiAbort === ctl) sp.push(sen); } : undefined);
    m.sources = lastSources.slice();
    const pcSrc = m.sources.find(x => /pubchem/i.test(x.url)); if (pcSrc) st.lastPc = pcSrc;
    if (aiAbort !== ctl) return;                     // interrupted by a newer question
    aiAbort = null;
    renderThread(); logAdd('AI chemist: "' + q.slice(0, 60) + '"', 'ai');
    if (sp && sp.n) { sp.end(); return; }          // already spoken sentence by sentence
    if (sp) { if (curSpeaker === sp) curSpeaker = null; }
    if (!speak(m.text)) sayBrowser(m.text, /[\u0600-\u06FF]/.test(m.text));
  } catch (e) {
    if (m._ctl && m._ctl.signal.aborted) { m.role = 'sys'; m.text = '(interrupted)'; renderThread(); return; }
    aiAbort = null; m.role = 'sys'; m.text = e && e.code === 'rate_limited' ? 'Too many questions. Wait a moment.' : 'The AI could not answer right now.' + (e && e.message ? ' (' + e.message + ')' : ''); renderThread();
  }
}

// ---------- refinery telemetry + process AI ----------
function telemetryInit() {
  const proc = $('proc-temp'); if (!proc) return;
  const card = proc.closest('article');
  const sub = card && card.querySelector('header p');
  if (!CFG.telemetryUrl) { if (sub) sub.textContent += ' · SIMULATED values (set a data source in Settings)'; return; }
  const pull = async () => {
    try {
      const r = await fetch(CFG.telemetryUrl, { cache: 'no-store' }); if (!r.ok) throw 0;
      const j = await r.json();
      Object.entries(j).forEach(([k, v]) => { if (SP.processUnits && SP.processUnits[k]) Object.assign(SP.processUnits[k], { temp: v.temp, pressure: v.pressure, h2s: v.h2s }); });
      SP.selectProcessUnit && SP.selectProcessUnit(SP.activeUnit);
      if (sub) sub.textContent = 'Live telemetry · ' + new Date().toLocaleTimeString();
    } catch (e) { if (sub) sub.textContent = 'Telemetry source not reachable · showing last values'; }
  };
  pull(); setInterval(pull, Math.max(10, CFG.telemetryEverySec || 30) * 1000);
}
async function processAsk(raw, unit, ansEl, actEl, speakFb) {
  ansEl.textContent = 'Thinking…'; actEl.textContent = '';
  const prompt = `${CHEMIST_RULES}
You are now answering a refinery process question for unit ${unit.code}. Telemetry (${CFG.telemetryUrl ? 'live feed' : 'SIMULATED demo values, say so'}): temperature ${unit.temp}, pressure ${unit.pressure}, H2S ${unit.h2s}, status ${unit.statusLabel || ''}.
Answer in at most 3 sentences, then a last line starting with "Action:" giving one concrete next step. Do not invent readings or limits you were not given.

Question: ${raw}`;
  try {
    const text = await aiCall([{ role: 'user', content: prompt }], (t) => { ansEl.textContent = t.replace(/\n?Action:[\s\S]*$/, ''); });
    const parts = text.split(/\n?(?=Action:)/);
    ansEl.textContent = parts[0].trim(); actEl.textContent = (parts[1] || '').trim();
    logAdd('Process AI (' + unit.code + '): "' + raw.slice(0, 50) + '"', 'ai');
    speakFb(unit.code + ': ' + parts[0].trim(), false);
  } catch (e) { ansEl.textContent = 'AI could not answer right now.'; }
}

// =====================================================================
// DASHBOARD PAGE
// =====================================================================
function dashboardInit() {
  const today = new Date().toDateString();
  const log = logGet();
  const scans = log.filter(x => x.kind === 'scan' && new Date(x.t).toDateString() === today).length;

  // live PubChem for the scan pipeline + resource cards
  const sub = $('res-pubchem-sub');
  const refresh = async () => {
    const k = SP.activeTarget, cid = KNOWN_CID[k];
    try { await pubchemLookup(KNOWN_Q[k], cid); } catch (e) {}   // warms the offline cache only
  };
  refresh();
  document.querySelectorAll('[data-target], .target-tab, [data-target-key]').forEach(b => b.addEventListener('click', () => setTimeout(refresh, 50)));
  document.querySelectorAll('.resource-card').forEach(card => card.addEventListener('click', () => resourceLive(card.dataset.resourceKey)));
  const sync = $('btn-sync-to-bench');
  sync && sync.addEventListener('click', () => { if (lastLive) { ls.set('cp-offline-' + lastLive.cid, lastLive); logAdd('Cached ' + lastLive.title + ' offline', 'sds', lastLive.title); } });
  // device health from the real scan record
  const health = $('metric-health-status'); if (health && !log.length) health.title = 'No device data yet';
  labInit();
}

// ---------- lab data: instruments, calibration, departments ----------
const lab = { data: null, src: 'stitch' };
const deep = (o) => JSON.parse(JSON.stringify(o));
async function labLoad() {
  if (env.db) {
    try { const snap = await env.db.doc('lab/data').get(); if (snap.exists) { lab.data = deep(snap.data()); lab.src = 'shared'; } } catch (e) {}
  } else if (env.server && CFG.labDataEndpoint) {
    try { const r = await fetch(CFG.labDataEndpoint, { cache: 'no-store' }); if (r.ok) { lab.data = await r.json(); lab.src = 'server'; } } catch (e) {}
  }
  if (!lab.data && CFG.labDataFile) {
    try { const r = await fetch(CFG.labDataFile, { cache: 'no-store' }); if (r.ok) { lab.data = await r.json(); lab.src = 'file'; } } catch (e) {}
  }
}
const daysTo = (d) => { const t = new Date(); t.setHours(0, 0, 0, 0); const x = new Date(d + 'T00:00:00'); return Math.round((x - t) / 864e5); };
function labApply() {
  const d = lab.data; if (!d) return;
  Object.entries(d.INSTRUMENTS || {}).forEach(([k, v]) => {
    const tgt = SP.INSTRUMENTS && SP.INSTRUMENTS[k]; if (!tgt) return;
    Object.assign(tgt, deep(v));
    if (v.nextCalibration) {
      const n = daysTo(v.nextCalibration);
      tgt.service = n < 0 ? `Calibration OVERDUE · ${-n}d` : n === 0 ? 'Calibration due today' : `Calibration due · ${n}d`;
      tgt.healthClass = n < 0 ? 'bg-light-error text-light-on-error' : n <= 7 ? 'bg-hazard-amber-container text-on-hazard-amber-container' : 'bg-safe-teal-container text-on-safe-teal-container';
    }
    const tab = document.querySelector(`[data-inst-key="${k}"] span`); if (tab && v.tab) tab.textContent = v.tab;
  });
  Object.entries(d.DEPARTMENTS || {}).forEach(([k, v]) => { if (SP.DEPARTMENTS && SP.DEPARTMENTS[k]) Object.assign(SP.DEPARTMENTS[k], deep(v)); });
  SP.renderInstrument && SP.renderInstrument();
  SP.renderDepartment && SP.renderDepartment();
  // bays summary from calibration dates
  const due = Object.values(d.INSTRUMENTS || {}).filter(v => v.nextCalibration).map(v => ({ tab: v.tab, n: daysTo(v.nextCalibration) })).sort((a, b) => a.n - b.n)[0];
  if (due && SP.DEPARTMENTS && SP.DEPARTMENTS.bays) { SP.DEPARTMENTS.bays.m2Label = 'Next Calibration'; SP.DEPARTMENTS.bays.m2Val = `${due.tab} · ${due.n < 0 ? 'overdue' : due.n + 'd'}`; SP.renderDepartment(); }
}
function labSnapshot() {
  // current values (Stitch defaults + edits) as one JSON document
  const base = lab.data ? deep(lab.data) : { _about: 'ChemPulse lab data', INSTRUMENTS: {}, DEPARTMENTS: {} };
  Object.entries(SP.INSTRUMENTS || {}).forEach(([k, v]) => { base.INSTRUMENTS[k] = Object.assign({ tab: '', nextCalibration: '' }, base.INSTRUMENTS[k] || {}, { name: v.name, spec: v.spec, health: v.health, drift: v.drift, logs: v.logs, errors: v.errors, manual: v.manual }); if (!base.INSTRUMENTS[k].nextCalibration) base.INSTRUMENTS[k].service = v.service; });
  Object.entries(SP.DEPARTMENTS || {}).forEach(([k, v]) => { base.DEPARTMENTS[k] = Object.assign({}, base.DEPARTMENTS[k] || {}, deep(v)); });
  return base;
}
async function labSave(data, pin) {
  data.updated = new Date().toISOString();
  if (env.db) { await env.db.doc('lab/data').set(data); lab.src = 'shared'; return 'ok'; }
  if (env.server && CFG.labDataEndpoint) {
    const r = await fetch(CFG.labDataEndpoint, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Admin-Pin': pin || '' }, body: JSON.stringify(data) });
    if (r.status === 401) return 'pin';
    if (!r.ok) return 'error';
    lab.src = 'server'; return 'ok';
  }
  ls.set('cp-lab-local', data); return 'local';
}
function labBadge(card) {
  const map = { shared: 'Shared data', server: 'Live · server', file: 'lab-data.json', stitch: 'Sample data' };
  let b = card.querySelector('[data-lab-src]');
  if (!b) {
    b = document.createElement('div'); b.dataset.labSrc = '1';
    b.className = 'flex items-center justify-between gap-gutter-sm mt-gutter-sm';
    b.innerHTML = '<span class="font-mono text-mono-sm text-light-on-surface-variant" data-txt></span><button type="button" data-edit class="inline-flex items-center gap-1 min-h-[40px] px-gutter-md rounded bg-light-secondary-container text-light-on-secondary-container font-label text-label-lg"><span class="material-symbols-outlined text-[18px]">edit</span>Edit</button>';
    card.querySelector('header').after(b);
  }
  b.querySelector('[data-txt]').textContent = 'Source: ' + map[lab.src] + (lab.data && lab.data.updated ? ' · ' + new Date(lab.data.updated).toLocaleString() : '');
  return b;
}
function sheet(title, fields, onSave, extraHtml = '') {
  const w = document.createElement('div');
  w.className = 'fixed inset-0 z-50 bg-black/50 flex items-end justify-center';
  w.innerHTML = `<form class="w-full max-w-xl bg-light-surface-container-lowest rounded-t-xl p-gutter-lg max-h-[90vh] overflow-y-auto">
    <div class="flex items-center justify-between mb-gutter-md"><h2 class="font-headline text-headline-md"></h2><button type="button" data-x class="min-h-[44px] min-w-[44px] material-symbols-outlined">close</button></div>
    ${fields.map(f => `<label class="block mb-gutter-md"><span class="text-label-sm text-light-on-surface-variant">${esc(f.label)}</span>
      ${f.type === 'select' ? `<select name="${f.k}" class="mt-1 w-full min-h-[44px] px-gutter-md rounded border border-light-outline-variant bg-light-surface-container-low text-[16px]">${f.options.map(o => `<option${o === f.v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`
      : `<input name="${f.k}" type="${f.type || 'text'}" value="${esc(f.v || '')}" ${f.ph ? `placeholder="${esc(f.ph)}"` : ''} class="mt-1 w-full min-h-[44px] px-gutter-md rounded border border-light-outline-variant bg-light-surface-container-low text-[16px]">`}</label>`).join('')}
    ${extraHtml}
    ${env.server && !env.db ? `<label class="block mb-gutter-md"><span class="text-label-sm text-light-on-surface-variant">Admin PIN (needed to save shared data)</span><input name="__pin" type="password" inputmode="numeric" autocomplete="off" class="mt-1 w-full min-h-[44px] px-gutter-md rounded border border-light-outline-variant bg-light-surface-container-low text-[16px]"></label>` : ''}
    <p data-msg class="text-body-sm text-light-error mb-gutter-sm" hidden></p>
    <button class="w-full min-h-[52px] rounded bg-light-primary text-light-on-primary font-semibold">Save</button></form>`;
  w.querySelector('h2').textContent = title;
  document.body.appendChild(w);
  const close = () => w.remove();
  w.querySelector('[data-x]').onclick = close;
  w.onclick = (e) => { if (e.target === w) close(); };
  w.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target).entries());
    const msg = w.querySelector('[data-msg]');
    const res = await onSave(fd, fd.__pin).catch(() => 'error');
    if (res === 'pin') { msg.hidden = false; msg.textContent = 'Wrong admin PIN. Nothing was saved.'; return; }
    if (res === 'error') { msg.hidden = false; msg.textContent = 'Could not save. Check the connection.'; return; }
    close(); toast(res === 'local' ? 'Saved on this device only (no shared store connected).' : 'Saved for everyone.');
  };
  return w;
}
function editInstrument() {
  const k = SP.activeInst, base = (lab.data && lab.data.INSTRUMENTS && lab.data.INSTRUMENTS[k]) || {}, v = SP.INSTRUMENTS[k];
  const logs = (v.logs || []).map((l, i) => `<label class="flex items-center gap-gutter-sm py-1 text-body-sm"><input type="checkbox" name="__del${i}"> <span class="font-mono">${esc(l.time)}</span> ${esc(l.task)} <b>${esc(l.status)}</b></label>`).join('');
  sheet('Edit ' + (base.tab || v.name), [
    { k: 'tab', label: 'Tab label', v: base.tab || document.querySelector(`[data-inst-key="${k}"]`)?.textContent.trim() },
    { k: 'name', label: 'Instrument name', v: v.name }, { k: 'spec', label: 'Configuration', v: v.spec },
    { k: 'health', label: 'Health / uptime', v: v.health }, { k: 'drift', label: 'Accuracy drift', v: v.drift },
    { k: 'nextCalibration', label: 'Next calibration date', type: 'date', v: base.nextCalibration || '' },
    { k: 'service', label: 'Next service note (used when no date is set)', v: base.nextCalibration ? '' : v.service },
    { k: 'newTask', label: 'Add log entry (optional)', ph: 'e.g. 5-point calibration, ASTM D5453' },
    { k: 'newStatus', label: 'Result', type: 'select', options: ['PASS', 'WARN', 'FAIL'], v: 'PASS' }
  ], async (f, pin) => {
    const data = labSnapshot(); const t = data.INSTRUMENTS[k];
    ['tab', 'name', 'spec', 'health', 'drift', 'nextCalibration'].forEach(x => { t[x] = (f[x] || '').trim(); });
    if (!t.nextCalibration && f.service) t.service = f.service.trim();
    t.logs = (t.logs || []).filter((_, i) => !f['__del' + i]);
    if ((f.newTask || '').trim()) { const d = new Date(); t.logs.unshift({ time: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${hhmm(d)}`, task: f.newTask.trim(), status: f.newStatus }); logAdd(`${t.tab || k}: ${f.newTask.trim()} ${f.newStatus}`, 'calibration'); }
    const r = await labSave(data, pin);
    if (r === 'ok' || r === 'local') { lab.data = data; labApply(); labBadge(instCard); logAdd('Edited instrument ' + (t.tab || k), 'admin'); }
    return r;
  }, logs ? `<p class="text-label-sm text-light-on-surface-variant mb-1">Tick log entries to delete</p><div class="mb-gutter-md">${logs}</div>` : '');
}
function editDepartment() {
  const k = SP.activeDept, v = SP.DEPARTMENTS[k];
  sheet('Edit ' + v.title, [
    { k: 'title', label: 'Area', v: v.title }, { k: 'role', label: 'Role', v: v.role }, { k: 'access', label: 'Access level', v: v.access },
    { k: 'desc', label: 'Workflow', v: v.desc }, { k: 'm1Label', label: 'Metric 1 label', v: v.m1Label }, { k: 'm1Val', label: 'Metric 1 value', v: v.m1Val },
    { k: 'm2Label', label: 'Metric 2 label', v: v.m2Label }, { k: 'm2Val', label: 'Metric 2 value', v: v.m2Val }
  ], async (f, pin) => {
    const data = labSnapshot(); Object.assign(data.DEPARTMENTS[k], Object.fromEntries(Object.entries(f).filter(([x]) => !x.startsWith('__')).map(([x, y]) => [x, y.trim()])));
    const r = await labSave(data, pin);
    if (r === 'ok' || r === 'local') { lab.data = data; labApply(); labBadge(deptCard); logAdd('Edited ' + data.DEPARTMENTS[k].title, 'admin'); }
    return r;
  });
}
let instCard = null, deptCard = null;
async function labInit() {
  if (!window.CP || !window.CP.INSTRUMENTS) return;   // Stitch code is kept as exported: no editor hooks
  await labLoad();
  if (!lab.data) { const loc = ls.get('cp-lab-local', null); if (loc) { lab.data = loc; lab.src = 'stitch'; } }
  labApply();
  instCard = $('inst-name') && $('inst-name').closest('article');
  deptCard = $('dept-title') && $('dept-title').closest('article');
  if (instCard) { labBadge(instCard).querySelector('[data-edit]').onclick = editInstrument; document.querySelectorAll('[data-inst-key]').forEach(b => b.addEventListener('click', () => setTimeout(() => labBadge(instCard), 0))); }
  if (deptCard) labBadge(deptCard).querySelector('[data-edit]').onclick = editDepartment;
  if (env.db) env.db.doc('lab/data').onSnapshot(s => { if (s.exists && !s.metadata?.hasPendingWrites) { lab.data = deep(s.data()); lab.src = 'shared'; labApply(); instCard && labBadge(instCard); deptCard && labBadge(deptCard); } }, () => {});
}

let lastLive = null;
async function resourceLive(key) {
  const body = $('modal-res-body'); if (!body) return;
  const add = (html) => { const p = document.createElement('div'); p.className = 'mt-gutter-sm p-gutter-sm rounded bg-safe-teal-container text-on-safe-teal-container text-body-sm'; p.innerHTML = html; body.prepend(p); return p; };
  const k = SP.activeTarget, cid = KNOWN_CID[k];
  if (key === 'hardware') {
    add(CFG.labopsDocsUrl ? `<a class="underline font-semibold" target="_blank" rel="noopener" href="${esc(CFG.labopsDocsUrl)}">Open LabOps docs ↗</a>` : 'LabOps docs are not linked yet. Add the SOP address in Settings.');
    return;
  }
  const link = key === 'osha' ? CFG.oshaUrl : `${CFG.pubchemBase}/compound/${cid}`;
  const p = add(`<a class="underline font-semibold" target="_blank" rel="noopener" href="${esc(link)}">Open ${key === 'osha' ? 'OSHA chemical database' : 'PubChem record'} ↗</a><div data-live class="mt-1">Loading live data…</div>`);
  try {
    const d = await pubchemLookup(KNOWN_Q[k], cid); lastLive = d;
    p.querySelector('[data-live]').innerHTML = `<b>Live · PubChem CID ${esc(d.cid)}</b><br>${esc(d.title)} · ${esc(d.formula)} · ${esc(d.mw)} g/mol<br>Signal: ${esc(d.signal || 'n/a')}<br>${d.h.slice(0, 5).map(esc).join('<br>')}`;
  } catch (e) { p.querySelector('[data-live]').textContent = pcMsg() + ' The rows below are the stored bench values.'; }
}

// ---------- chemical database (dashboard + hub): search PubChem when not stored ----------
function chemDbInit(searchId, listId) {
  const input = $(searchId), list = $(listId); if (!input || !list) return;
  const offer = () => {
    const q = input.value.trim(); list.querySelector('[data-cp-pc]')?.remove();
    if (q.length < 3) return;
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.cpPc = '1';
    b.className = 'w-full mt-gutter-sm min-h-[44px] px-gutter-md rounded border border-scan-cyan text-light-primary font-label text-label-lg inline-flex items-center justify-center gap-gutter-xs';
    b.innerHTML = '<span class="material-symbols-outlined text-[18px]">travel_explore</span><span></span>';
    b.querySelector('span:last-child').textContent = `Search PubChem for “${q}”`;
    b.onclick = () => msdsLive(q);
    list.appendChild(b);
  };
  input.addEventListener('input', () => setTimeout(offer, 0));
}
async function msdsLive(q, cid) {
  const modal = $('msds-modal'); if (!modal) return;
  const set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
  set('msds-modal-title', q); set('msds-modal-cas', 'PubChem'); set('msds-modal-signal', '…');
  const body = $('msds-modal-body'); if (body) body.textContent = 'Loading live data from PubChem…';
  modal.hidden = false;
  try {
    const d = await pubchemLookup(q, cid);
    set('msds-modal-title', `${d.formula} · ${d.title}`); set('msds-modal-cas', `PubChem CID ${d.cid}`); set('msds-modal-signal', (d.signal || 'n/a').toUpperCase());
    const sig = $('msds-modal-signal'); if (sig) sig.className = 'inline-flex items-center px-gutter-xs py-0.5 rounded-sm font-label text-label-sm ' + (/danger/i.test(d.signal) ? 'bg-light-error text-light-on-error' : 'bg-hazard-amber-container text-on-hazard-amber-container');
    if (body) {
      body.innerHTML = `<div class="grid grid-cols-2 gap-gutter-xs"><div class="p-gutter-sm rounded bg-light-surface-container-low border border-light-outline-variant"><span class="block text-label-sm text-light-on-surface-variant">Molar Mass</span><span class="font-mono text-mono-sm" data-f="mw"></span></div>
        <div class="p-gutter-sm rounded bg-light-surface-container-low border border-light-outline-variant"><span class="block text-label-sm text-light-on-surface-variant">Formula</span><span class="font-mono text-mono-sm" data-f="formula"></span></div></div>
        <div class="mt-gutter-sm p-gutter-sm rounded bg-light-surface-container-low border border-light-outline-variant"><span class="block text-label-sm text-light-on-surface-variant mb-1">GHS hazard statements (PubChem)</span><div data-f="h" class="text-body-sm grid gap-1"></div></div>
        <a data-f="link" target="_blank" rel="noopener" class="mt-gutter-sm inline-flex items-center gap-1 min-h-[44px] font-label text-label-lg text-light-primary underline">Open full safety record on PubChem ↗</a>
        <p class="mt-1 text-body-sm text-light-on-surface-variant">Live data. Confirm against your supplier SDS before use.</p>`;
      body.querySelector('[data-f=mw]').textContent = d.mw + ' g/mol';
      body.querySelector('[data-f=formula]').textContent = d.formula;
      const hl = body.querySelector('[data-f=h]');
      (d.h.length ? d.h.slice(0, 8) : ['No GHS classification listed']).forEach(x => { const p = document.createElement('p'); p.textContent = x.replace(/\s*\(\d+(\.\d+)?%\)/, ''); hl.appendChild(p); });
      body.querySelector('[data-f=link]').href = d.lcss;
    }
    logAdd('MSDS (PubChem): ' + d.title, 'sds', d.title);
  } catch (e) { if (body) body.textContent = e && e.code === 'not_found' ? `PubChem has no compound named “${q}”.` : pcMsg(); }
}

// =====================================================================
// HUB + CLINICAL PAGES
// =====================================================================
function scansMetric() {
  // Stitch shows "14" scans: replace with scans logged today on this device
  const today = new Date().toDateString();
  const n = logGet().filter(x => x.kind === 'scan' && new Date(x.t).toDateString() === today).length;
  const set = $('metric-scans-val');
  if (set) { set.textContent = String(n); return; }
  document.querySelectorAll('span,p').forEach(el => {
    if (!/^(Active Scans|Scans)$/.test(el.textContent.trim())) return;
    const box = el.closest('div'); const num = box && [...box.parentElement.querySelectorAll('span,p')].find(x => x.textContent.trim() === '14');
    if (num) { num.textContent = String(n); num.title = 'Scans logged today on this device'; }
  });
}
async function hubInit() {
  chemDbInit('hub-chem-search', 'hub-chem-list');
}


// ---------- cleanup approved by the user: hide duplicates and controls that do nothing useful ----------
// Hidden (not deleted from the Stitch files) so Stitch's own scripts keep working.
function tidyScreens() {
  const st = document.createElement('style');
  st.textContent = '#btn-roaming-chemist,#btn-toggle-roam,#btn-ai-voice,#btn-device-hub,a[href*="ClinicalHub"],.cp-hide{display:none!important}';
  document.head.appendChild(st);
  const hide = (el) => { if (el) el.classList.add('cp-hide'); };
  const rc = $('btn-roaming-chemist');                       // the moving chemist and its "Camera · Ready" label
  if (rc && rc.parentElement && rc.parentElement.querySelectorAll('button,a').length === 1 && rc.parentElement !== document.body) hide(rc.parentElement);
  const byText = (sel, re) => [...document.querySelectorAll(sel)].filter(e => re.test(e.textContent.replace(/\s+/g, ' ')));
  byText('header a', /^\s*\S*\s*Scan\s*$/).forEach(hide);   // "Scan" at the top (the bottom bar has it)
  if (PAGE === 'scanner') byText('[aria-label="Scanner action modules"] button', /Fleet & Deploy|Refinery & AI|Admin Support/).forEach(hide);
  if (PAGE === 'dashboard') byText('[aria-label="Dashboard module navigation"] button', /AI Assistant/).forEach(hide);
}
// =====================================================================
window.CPCore = { speak, aiReady, processAsk, chatReady, chatSend, verifyPin, openDeployConsole, pubchemLookup, logAdd };
injectNav();
tidyScreens();
detectBackends().then(() => {
  chemistSheetInit();
  voiceInit();
  if (PAGE === 'scanner') scannerInit();
  if (PAGE === 'dashboard') { dashboardInit(); chemDbInit('chem-db-search', 'chem-db-list'); }
  if (PAGE === 'hub') hubInit();
});
if ('serviceWorker' in navigator && location.protocol === 'https:' && !(window.claude && window.claude.use)) navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => {});
})();
