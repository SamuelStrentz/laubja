// Réseau d'abord, copie locale hors connexion.
const CACHE = 'laubja-0.2.1';
const BASE = ['./', 'css/style.css', 'js/app.js', 'js/calc.js', 'js/analyse.js', 'js/store.js', 'js/graphe.js', 'data/taux.json', 'data/communes.json', 'data/ventes.json', 'data/etat.json', 'polices/bricolage.woff2', 'icons/icone.svg', 'manifest.webmanifest'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(BASE)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(l => Promise.all(l.filter(k => k.startsWith('laubja-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const cle = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); e.waitUntil(caches.open(CACHE).then(k => k.put(cle, c))); } return r; }).catch(async () => (await caches.match(cle)) || Response.error()));
});
