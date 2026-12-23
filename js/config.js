// ChemPulse connections. Edit these values (or use the ⚙ Settings sheet in the app,
// which saves per device). Empty string = not connected yet.
window.CP_CONFIG = {
  benchName: 'Bench #4',

  // Netlify functions shipped in /netlify/functions (work after deploy)
  // Claude: Netlify function on Netlify, /api/ask on Vercel (both use the host's AI Gateway, no key needed)
  aiEndpoint: /netlify\.app$/.test(location.hostname) ? '/.netlify/functions/ask' : '/api/ask',
  chatEndpoint: '/.netlify/functions/chat',     // shared Lab Ops / EHS chat (Netlify Blobs)
  pinEndpoint: '/.netlify/functions/pin',
  labDataEndpoint: '/.netlify/functions/labdata', // shared instruments / calibration / departments
  labDataFile: '../data/lab-data.json',             // starting data, used until something is saved       // admin PIN check (needs ADMIN_PIN on Netlify)
  pubchemProxy: '/.netlify/functions/pubchem',  // used only if the browser cannot reach PubChem directly

  // Live data sources
  pubchemBase: 'https://pubchem.ncbi.nlm.nih.gov',
  oshaUrl: 'https://www.osha.gov/chemicaldata',
  // JSON endpoint for refinery telemetry, e.g. a PI Web API / DCS historian proxy. Expected shape:
  // { "fccu": {"temp":"538 °C","pressure":"2.41 bar","h2s":"14.2 ppm"}, "crude": {...}, "hds": {...} }
  telemetryUrl: '',
  telemetryEverySec: 30,
  // Your LabOps hardware / calibration SOP location (SharePoint, Drive, intranet…)
  labopsDocsUrl: '',
  // Where "Open Deployment Console" goes after the admin PIN is accepted
  deployConsoleUrl: 'https://app.netlify.com/'
};
