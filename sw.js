// Lets the game open with no internet. The page itself comes from the net when it can; the game files come from the version on the phone.
const NAME = 'lamp-', PAGE = 'page-lamp', SHELL = ['./', 'app.js', 'logo.png', 'icon-180.png', 'manifest.webmanifest'];
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(PAGE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))); });
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
const late = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(no, ms))]);
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url), n = u.pathname.split('/').pop();
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.search) return;
  const shell = e.request.mode === 'navigate' || SHELL.includes(n);
  e.respondWith((async () => {
    if (shell) {
      const c = await caches.open(PAGE), key = e.request.mode === 'navigate' ? './' : n;
      try { const r = await late(fetch(e.request, e.request.mode === 'navigate' ? {} : { cache: 'no-cache' }), 4000); if (!r.ok) throw r.status; c.put(key, r.clone()); return r; }     // a closed site gives 404: then use the page on the phone
      catch { return (await c.match(key)) || fetch(e.request); }
    }
    const all = (await caches.keys()).filter((k) => k.startsWith(NAME)).sort((a, b) => b.slice(5) - a.slice(5));
    for (const k of all) { const c = await caches.open(k); if (await c.match('done')) { const r = await c.match(n); if (r) return r; break; } }
    return fetch(e.request);
  })());
});
