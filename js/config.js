// ChemPulse connections. Edit these values (or use the ⚙ Connections sheet in the app,
// which saves per device). Empty string = not connected.
window.CP_CONFIG = {
  benchName: 'Bench #4',

  // Dr. Nova runs on this site's own server (Cloudflare Worker, /api/ask)
  aiEndpoint: '/api/ask',
  chatEndpoint: '',          // no shared chat server (Netlify was removed)
  pinEndpoint: '',
  labDataEndpoint: '',
  labDataFile: '../data/lab-data.json',   // lab instruments, calibration dates, departments
  pubchemProxy: '',

  // Live data sources
  pubchemBase: 'https://pubchem.ncbi.nlm.nih.gov',
  oshaUrl: 'https://www.osha.gov/chemicaldata',
  // JSON endpoint for refinery telemetry, e.g. a PI Web API / DCS historian proxy
  telemetryUrl: '',
  telemetryEverySec: 30,
  labopsDocsUrl: '',
  deployConsoleUrl: ''
};
