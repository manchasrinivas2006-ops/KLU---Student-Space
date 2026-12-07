import type { VercelConfig } from '@vercel/config/v1';
import { PUBLIC_PATHS } from './src/public-routes.mjs';

export const config: VercelConfig = {
  framework: 'vite',
  buildCommand: 'npm run build',
  outputDirectory: 'dist',
  // Keep response header keys and values literal for Vercel's config validation.
  headers: [
    {
      source: '/api(/.*)?',
      headers: [{ key: 'x-vercel-enable-rewrite-caching', value: '0' }],
    },
    {
      source: '/app(/|/index\\.html)?',
      headers: [
        { key: 'Cache-Control', value: 'no-store' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        {
          key: 'Content-Security-Policy',
          value: "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; base-uri 'none'; frame-ancestors 'none'; frame-src 'none'; form-action 'none'; object-src 'none'",
        },
      ],
    },
  ],
  rewrites: [
    { source: '/api/:path*', destination: '/api?__kl_st_path=:path*' },
    ...['/app', ...PUBLIC_PATHS.filter((path) => path !== '/')].map((source) => ({
      source,
      destination: `${source}/index.html`,
    })),
  ],
};
