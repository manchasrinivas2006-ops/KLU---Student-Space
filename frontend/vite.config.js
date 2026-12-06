import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createAdSenseConfig } from './src/adsense-config.mjs';
import {
  buildRobots, buildSitemap, normalizePath, PRIVATE_PATHS, PUBLIC_PATHS, publicOrigin,
} from './src/public-routes.mjs';

const frontendRoot = fileURLToPath(new URL('.', import.meta.url));

function publicSeoFiles(environment) {
  const origin = publicOrigin(environment.VITE_PUBLIC_SITE_URL);
  const ads = createAdSenseConfig(environment);
  return {
    name: 'klust-public-seo-files',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: buildRobots(origin) });
      if (origin) this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: buildSitemap(origin) });
      if (ads.enabled) {
        this.emitFile({
          type: 'asset',
          fileName: 'ads.txt',
          source: `google.com, ${ads.clientId.slice(3)}, DIRECT, f08c47fec0942fa0\n`,
        });
      }
    },
    configurePreviewServer(server) {
      const notFoundFile = fileURLToPath(new URL('./dist/404.html', import.meta.url));
      const knownPages = new Set([...PUBLIC_PATHS, ...PRIVATE_PATHS]);
      server.middlewares.use((request, response, next) => {
        if (!['GET', 'HEAD'].includes(request.method ?? '')) return next();
        let pathname;
        try {
          pathname = normalizePath(new URL(request.url ?? '/', 'http://localhost').pathname);
        } catch (error) {
          return next(error);
        }
        if (pathname === '/api' || pathname.startsWith('/api/') || /\.[^/]+$/.test(pathname)) return next();
        if (knownPages.has(pathname)) {
          if (pathname !== '/') {
            const query = new URL(request.url ?? '/', 'http://localhost').search;
            request.url = `${pathname}/index.html${query}`;
          }
          return next();
        }
        readFile(notFoundFile).then((content) => {
          response.statusCode = 404;
          response.setHeader('content-type', 'text/html; charset=utf-8');
          response.setHeader('cache-control', 'no-cache');
          response.setHeader('content-length', content.length);
          response.end(request.method === 'HEAD' ? undefined : content);
        }).catch(next);
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const environment = loadEnv(mode, frontendRoot, 'VITE_');
  publicOrigin(environment.VITE_API_BASE_URL, 'VITE_API_BASE_URL');
  return {
    plugins: [react(), publicSeoFiles(environment)],
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      proxy: { '/api': 'http://127.0.0.1:8000' },
    },
  };
});
