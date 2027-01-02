import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'path';
import fs from 'fs';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'favicon.svg', 'apple-touch-icon-180x180.png', 'logo.svg'],
      manifest: {
        name: 'Bouwmeester',
        short_name: 'Bouwmeester',
        description: 'Beleidsportaal voor het Rijk',
        // The color of a primary button (--primitives-color-accent-850). An
        // installed app on Android paints its bottom system bar in this color
        // and its top bar in the theme-color of index.html, so keep them equal.
        // A manifest takes no variables. The phone copies this value into the
        // installed app and only refreshes it now and then.
        theme_color: '#461963',
        background_color: '#F6F6F7',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        lang: 'nl',
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        share_target: {
          action: '/share-target',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: {
            title: 'title',
            text: 'text',
            url: 'url',
            files: [
              {
                name: 'images',
                accept: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'],
              },
            ],
          },
        },
      },
      workbox: {
        importScripts: ['sw-share-target.js'],
        // Take over as soon as it is there instead of waiting for every tab to
        // close. Loading the page again is up to utils/appUpdate.ts.
        skipWaiting: true,
        clientsClaim: true,
        // 5 MB: the main chunk carries the NLDD design system. Below its size
        // the chunk silently drops out of the precache and the app stops
        // working offline.
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        // The kinds of diagram are half of all code, and every new version would
        // fetch them again. They come from the server when a text has one.
        globIgnores: ['config.js', 'assets/diagrams/**'],
        // The page itself comes from the server, so that refreshing gives the
        // version that is live. From the precache it was always the one before.
        // Without these two lines the precache would still answer first.
        navigateFallback: null,
        directoryIndex: null,
        runtimeCaching: [
          {
            urlPattern: ({ request, url, sameOrigin }) =>
              sameOrigin && request.mode === 'navigate' && !/^\/(api|docs)\//.test(url.pathname),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'page-cache',
              networkTimeoutSeconds: 3,
              plugins: [
                {
                  fetchDidSucceed: async ({ response }) => {
                    if (response.status >= 500) throw new Error(`Status ${response.status}`);
                    return response;
                  },
                  // Keeps no copies of its own. No connection, a slow one or a
                  // server that is restarting: the page from the precache, which
                  // fits the files this worker has.
                  cacheWillUpdate: async () => null,
                  cachedResponseWillBeUsed: async () => {
                    const name = (await caches.keys()).find((key) => key.includes('-precache-'));
                    return name && (await caches.open(name)).match('/index.html', { ignoreSearch: true });
                  },
                },
              ],
            },
          },
          {
            urlPattern: /\/config\.js$/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'config-cache',
              networkTimeoutSeconds: 3,
              expiration: { maxEntries: 1, maxAgeSeconds: 60 * 5 },
            },
          },
        ],
      },
    }),
    {
      name: 'serve-root-docs',
      configureServer(server) {
        const docsDir = path.resolve(__dirname, '../docs');
        server.middlewares.use('/docs', (req, res, next) => {
          import('sirv').then((m) =>
            m.default(docsDir, { dev: true, etag: true })(req, res, next),
          ).catch(next);
        });
      },
    },
    {
      name: 'copy-root-docs',
      closeBundle() {
        const docsDir = path.resolve(__dirname, '../docs');
        const outDir = path.resolve(__dirname, 'dist/docs');
        if (!fs.existsSync(docsDir)) return;
        fs.mkdirSync(outDir, { recursive: true });
        for (const file of fs.readdirSync(docsDir)) {
          fs.copyFileSync(path.join(docsDir, file), path.join(outDir, file));
        }
      },
    },
  ],
  build: {
    rollupOptions: {
      output: {
        // What only mermaid needs, in a folder of its own: see globIgnores.
        chunkFileNames: (chunk) =>
          chunk.name.startsWith('mermaid') ||
          (chunk.moduleIds.length > 0 && chunk.moduleIds.every((id) =>
            /node_modules\/(mermaid|@mermaid-js|cytoscape[\w-]*|cose-base|layout-base|katex|langium|chevrotain[\w-]*|@chevrotain|roughjs)\//.test(id),
          ))
            ? 'assets/diagrams/[name]-[hash].js'
            : 'assets/[name]-[hash].js',
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: process.env.VITE_API_URL || 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },
});
