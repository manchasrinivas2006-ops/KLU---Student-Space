import { deploymentEnv, type VercelConfig } from '@vercel/config/v1';
import { PUBLIC_PATHS } from './src/public-routes.mjs';

const apiPath = '^(/api(?:/.*)?)$';
const apiDestination = 'https://klu-student-space-a21l.onrender.com$1';
const proxySecret = 'x-kl-st-proxy-secret';
const frontendHost = 'x-kl-st-frontend-host';
const publicPages = PUBLIC_PATHS.filter((path) => path !== '/').map((path) => path.slice(1)).join('|');

export const config: VercelConfig = {
  framework: 'vite',
  buildCommand: 'npm run build',
  outputDirectory: 'dist',
  routes: [
    {
      src: apiPath,
      dest: apiDestination,
      headers: { 'x-vercel-enable-rewrite-caching': '0', 'Cache-Control': 'no-store, private' },
      transforms: [
        {
          type: 'request.headers',
          op: 'set',
          target: { key: proxySecret },
          args: deploymentEnv('BACKEND_PROXY_SECRET'),
          env: ['BACKEND_PROXY_SECRET'],
        },
        {
          type: 'request.headers',
          op: 'set',
          target: { key: frontendHost },
          args: deploymentEnv('KL_ST_FRONTEND_HOST'),
          env: ['KL_ST_FRONTEND_HOST'],
        },
      ],
    },
    {
      src: '^/app(?:/index\\.html|/)?$',
      dest: '/app/index.html',
      methods: ['GET', 'HEAD'],
      headers: {
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
          + "base-uri 'none'; frame-ancestors 'none'; frame-src 'none'; form-action 'none'; object-src 'none'",
      },
    },
    { src: `^/(${publicPages})/?$`, dest: '/$1/index.html', methods: ['GET', 'HEAD'] },
    { handle: 'filesystem' },
    { handle: 'error' },
    { src: '^/.*$', dest: '/404.html', status: 404 },
  ],
};
