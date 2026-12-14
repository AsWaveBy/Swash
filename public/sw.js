const home = self.registration.scope;
const prefix = `swash-shell-${home}-`;
// Bump this version whenever a shell file changes. Existing tabs keep their complete version.
const version = prefix + '1.2.0';
const shell = new Set([
  '', 'styles.css', 'practice.css', 'logo.svg', 'fonts/figtree-latin-wght-normal.woff2',
  'manifest.webmanifest', 'icon-192.png', 'icon-512.png',
  'app.js', 'actions.js', 'completion.js', 'essay.js', 'library.js', 'limits.js',
  'backup.js', 'practice.js', 'export.js', 'scenes.js'
].map(path => new URL(path, home).href));

self.addEventListener('install', event => {
  // Only these clean requests can populate Cache Storage. addAll commits them together.
  const requests = [...shell].map(url => new Request(url, {
    cache: 'reload', credentials: 'omit', redirect: 'error', mode: 'same-origin'
  }));
  event.waitUntil(caches.open(version).then(cache => cache.addAll(requests)));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== version)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const example = request.mode === 'navigate' && request.url === home + '?example=1';
  const key = example ? home : request.url;
  if (!shell.has(key)) return;

  event.respondWith(caches.match(key, { cacheName: version })
    .catch(() => undefined)
    .then(response => response || fetch(request)));
});
