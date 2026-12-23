// ChemPulse service worker: app shell + data work offline.
const CACHE = 'chempulse-v13';
const SHELL = ['./', './index.html', './scanner-main/ChemPulseScanner.html', './chem-command-hub/ChemPulseCommandHub.html', './chem-dashboard/ChemPulseDashboard.html',
  './chem-dashboard-clinical/ChemPulseClinicalHub.html', './chem-matrix/ChemPulseMatrix.html', './js/config.js', './js/core.js', './data/lab-data.json', './manifest.json', './icons/icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.pathname.startsWith('/.netlify/functions/') || url.pathname.startsWith('/voices/') || url.pathname.startsWith('/api/')) return;
  if (url.origin === location.origin) {
    e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
  } else {
    e.respondWith(caches.match(e.request).then(h => h || fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; })));
  }
});
