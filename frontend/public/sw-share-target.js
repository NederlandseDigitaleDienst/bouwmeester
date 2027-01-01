// Service worker handler for Web Share Target API.
// Intercepts POST to /share-target, caches the shared files,
// and redirects to the SPA route as a GET.

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (
    url.pathname === '/share-target' &&
    event.request.method === 'POST'
  ) {
    event.respondWith(handleShareTarget(event.request));
  }
});

async function handleShareTarget(request) {
  const formData = await request.formData();
  const cache = await caches.open('share-target-cache');

  // Collect shared files
  const files = formData.getAll('images');
  const title = formData.get('title') || '';
  // A shared link comes in `url` on one phone and in `text` on the other.
  const text = [...new Set([formData.get('text'), formData.get('url')])].filter(Boolean).join('\n');

  // Store metadata
  await cache.put(
    '/_share-meta',
    new Response(JSON.stringify({ title, text, fileCount: files.length }), {
      headers: { 'Content-Type': 'application/json' },
    }),
  );

  // Store each file
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const arrayBuffer = await file.arrayBuffer();
    await cache.put(
      `/_share-file-${i}`,
      new Response(arrayBuffer, {
        headers: {
          'Content-Type': file.type,
          // A header takes no accents or special spaces, and a file name has them.
          'X-Filename': encodeURIComponent(file.name),
        },
      }),
    );
  }

  // Redirect to the SPA route (GET)
  return Response.redirect('/share-target?received=1', 303);
}
