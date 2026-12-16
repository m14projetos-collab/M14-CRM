// M14 CRM — service worker: página e arquivos do app com rede primeiro (cache como reserva offline).
// Nunca guarda respostas do Supabase, BrasilAPI, IBGE ou da IA.
const CACHE = "m14-crm-v30";
const NO_CACHE = /supabase\.co|brasilapi\.com\.br|cnpja\.com|nominatim\.openstreetmap\.org|overpass|servicodados\.ibge\.gov\.br|generativelanguage\.googleapis\.com/;
self.addEventListener("install", e => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || NO_CACHE.test(req.url)) return;
  const url = new URL(req.url);
  if (url.origin !== location.origin && !/cdn\.jsdelivr\.net/.test(url.host)) return;
  e.respondWith(fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req).then(r => r || (req.mode === "navigate" ? caches.match("./") : undefined))));
});
