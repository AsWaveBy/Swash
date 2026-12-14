const home = self.registration.scope;
const prefix = `swash-shell-${home}-`;
// Bump this version whenever a shell file changes. Existing tabs keep their complete version.
const version = prefix + '1.4.0';
const shell = new Set([
  '', 'styles.css', 'practice.css', 'logo.svg', 'fonts/figtree-latin-wght-normal.woff2',
  'manifest.webmanifest', 'icon-192.png', 'icon-512.png',
  'app.js', 'actions.js', 'completion.js', 'essay.js', 'library.js', 'limits.js',
  'backup.js', 'practice.js', 'export.js', 'scenes.js', 'schedule.js', 'ui.js', 'diff.js',
  'documents.js', 'example.js', 'trial.js', 'challenge.js', 'prompts.css', 'i18n.js', 'en.js',
  'notebook.js', 'categories.js', 'report.js', 'feedback.js', 'feedback.css'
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
  const url = new URL(request.url);
  const entry = request.mode === 'navigate' && url.origin + url.pathname === home
    && [...url.searchParams].every(([key, value]) => key === 'lang'
      ? value === 'en' || value === 'zh'
      : (key === 'example' || key === 'practice') && value === '1');
  // Versioned entry points bypass a previous worker on new deep links.
  // Reuse only our exact shell files, including a retried module request.
  const key = entry ? home : request.url.replace(/(\.(?:js|css))\?v=1\.4(?:&retry=\d+)?$/, '$1');
  if (!shell.has(key)) return;

  event.respondWith(caches.match(key, { cacheName: version })
    .catch(() => undefined)
    .then(response => response || fetch(request)));
});
