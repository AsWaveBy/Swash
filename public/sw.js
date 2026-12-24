const home = self.registration.scope;
const prefix = `swash-shell-${home}-`;
// Bump this version whenever a shell file changes. Existing tabs keep their complete version.
const revision = '1.4.15';
const version = prefix + revision;
const revised = new Set([
  'app.js', 'styles.css', 'i18n.js', 'zh.js', 'actions.js', 'essay.js', 'prompts.js', 'challenge.js', 'documents.js', 'export.js', 'backup.js',
  'limits.js', 'scenes.js', 'account.js', 'account.css', 'library.js', 'sync.js', 'merge.js'
]);
const shell = new Set([
  '', 'styles.css', 'practice.css', 'logo.svg', 'fonts/figtree-latin-wght-normal.woff2',
  'manifest.webmanifest', 'icon-192.png', 'icon-512.png',
  'app.js', 'actions.js', 'essay.js', 'library.js', 'limits.js',
  'backup.js', 'practice.js', 'export.js', 'scenes.js', 'schedule.js', 'ui.js', 'diff.js',
  'documents.js', 'example.js', 'trial.js', 'challenge.js', 'prompts.js', 'prompts.css', 'i18n.js', 'zh.js',
  'notebook.js', 'categories.js', 'report.js', 'feedback.js', 'feedback.css', 'account.js', 'account.css', 'sync.js', 'merge.js'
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
  // Never serve a changed module to an older page, even on the first rollback visit.
  const key = entry ? home : url.origin + url.pathname;
  if (!shell.has(key)) return;
  if (!entry) {
    const name = key.slice(home.length);
    const changed = revised.has(name);
    if (changed || url.search) {
      if (!/\.(js|css)$/.test(name)) return;
      const query = url.search.replace(/&retry=\d+$/, '');
      if (query !== '?v=' + (changed ? revision : '1.4')) return;
    }
  }

  event.respondWith(caches.match(key, { cacheName: version })
    .catch(() => undefined)
    .then(response => response || fetch(request)));
});
