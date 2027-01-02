// While a new version goes live, the page can come from the new server and its
// script from the old one, which does not have it. Then nothing appears at all,
// so load the page once more. Files that are missing later on, when someone may
// be typing, are for utils/appUpdate.ts.
window.addEventListener('error', function (e) {
  var el = e.target;
  if (!el || el.tagName !== 'SCRIPT' || el.type !== 'module') return;
  // Not over and over when it stays away.
  var key = 'vite-preload-reload';
  try {
    var last = sessionStorage.getItem(key);
    if (last && Date.now() - Number(last) < 60000) return;
    sessionStorage.setItem(key, String(Date.now()));
  } catch {
    return;
  }
  setTimeout(function () { window.location.reload(); }, 2000);
}, true);
