// Auto-reload when chunks from a previous deploy are no longer available.
// After a new deployment, hashed asset filenames change and the old
// index.html (served from browser cache) references stale chunks.
// Nginx's try_files fallback returns index.html (text/html) instead of JS,
// causing "Failed to load module script" errors.
window.addEventListener('vite:preloadError', function (e) {
  e.preventDefault();
  // Guard against infinite reload loops (e.g. when a service worker
  // serves a stale index.html that keeps referencing missing chunks).
  var key = 'vite-preload-reload';
  var last = sessionStorage.getItem(key);
  if (last && Date.now() - Number(last) < 10000) return;
  sessionStorage.setItem(key, String(Date.now()));
  window.location.reload();
});
