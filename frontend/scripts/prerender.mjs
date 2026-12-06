import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { createServer, loadEnv } from 'vite';
import { createAdSenseConfig } from '../src/adsense-config.mjs';
import {
  buildStructuredData, pageMetadata, PRIVATE_PATHS, PUBLIC_PATHS, publicOrigin,
} from '../src/public-routes.mjs';

const frontendRoot = fileURLToPath(new URL('..', import.meta.url));
const outputRoot = resolve(frontendRoot, 'dist');
const mode = process.argv[2] ?? 'production';
const environment = loadEnv(mode, frontendRoot, 'VITE_');
const origin = publicOrigin(environment.VITE_PUBLIC_SITE_URL);
const adsense = createAdSenseConfig(environment);
const searchVerification = String(environment.VITE_GOOGLE_SITE_VERIFICATION ?? '').trim();
const server = await createServer({
  root: frontendRoot,
  mode,
  configFile: resolve(frontendRoot, 'vite.config.js'),
  server: { middlewareMode: true, hmr: false },
  appType: 'custom',
  logLevel: 'error',
});

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function applyMetadata(html, path, privatePage = false, guideArticles = []) {
  const metadata = privatePage
    ? {
      title: 'Student sign-in · KLU ST',
      description: 'Use the local KLU ST app for ERP sign-in, or explore public calculators and student guides.',
      robots: 'noindex, nofollow',
      notFound: false,
    }
    : pageMetadata(path, origin);
  const tags = [
    `<meta name="robots" content="${metadata.robots}" />`,
    `<meta name="description" content="${escapeHtml(metadata.description)}" />`,
  ];
  if (!privatePage && !metadata.notFound) {
    tags.push(
      '<meta property="og:type" content="website" />',
      `<meta property="og:title" content="${escapeHtml(metadata.title)}" />`,
      `<meta property="og:description" content="${escapeHtml(metadata.description)}" />`,
      `<meta property="og:image" content="${escapeHtml(metadata.openGraphImage)}" />`,
      `<meta property="og:image:alt" content="${escapeHtml(metadata.openGraphImageAlt)}" />`,
      '<meta name="twitter:card" content="summary_large_image" />',
      `<meta name="twitter:title" content="${escapeHtml(metadata.title)}" />`,
      `<meta name="twitter:description" content="${escapeHtml(metadata.description)}" />`,
      `<meta name="twitter:image" content="${escapeHtml(metadata.openGraphImage)}" />`,
    );
    if (metadata.openGraphUrl) {
      tags.push(`<meta property="og:url" content="${escapeHtml(metadata.openGraphUrl)}" />`);
    }
    if (metadata.canonical) tags.push(`<link rel="canonical" href="${escapeHtml(metadata.canonical)}" />`);
    if (searchVerification) {
      tags.push(`<meta name="google-site-verification" content="${escapeHtml(searchVerification)}" />`);
    }
    if (adsense.verificationCode) {
      tags.push(`<meta name="google-adsense-account" content="${escapeHtml(adsense.verificationCode)}" />`);
    }
  }
  const structuredData = !privatePage && !metadata.notFound
    ? buildStructuredData(path, origin, guideArticles)
    : null;
  const jsonLdTag = structuredData
    ? `<script type="application/ld+json">${JSON.stringify(structuredData).replace(/</g, '\\u003c')}</script>`
    : '';
  return html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(metadata.title)}</title>`)
    .replace(/<meta[^>]+(?:name|property)="(?:robots|description|og:[^"]+|twitter:[^"]+|google-site-verification|google-adsense-account)"[^>]*\/?>/gi, '')
    .replace(/<link[^>]+rel="canonical"[^>]*\/?>/gi, '')
    .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/gi, '')
    .replace(/<\/head>/i, `  ${tags.join('\n  ')}\n  ${jsonLdTag}\n  </head>`);
}

try {
  const { PublicSite, guides } = await server.ssrLoadModule('/src/PublicSite.jsx');
  const { PublicWorkspace } = await server.ssrLoadModule('/src/PublicWorkspace.jsx');
  const template = await readFile(resolve(outputRoot, 'index.html'), 'utf8');
  for (const path of PUBLIC_PATHS) {
    const app = React.createElement(PublicSite, { path });
    const markup = renderToString(app);
    const routeHtml = applyMetadata(
      template.replace('<div id="root"></div>', `<div id="root">${markup}</div>`),
      path,
      false,
      guides,
    );
    const relativePath = path === '/' ? 'index.html' : `${path.slice(1)}/index.html`;
    const filePath = resolve(outputRoot, relativePath);
    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(filePath, routeHtml, 'utf8');
  }
  const workspaceMarkup = renderToString(React.createElement(PublicWorkspace));
  for (const path of PRIVATE_PATHS) {
    const privateHtml = applyMetadata(template.replace('<div id="root"></div>', `<div id="root">${workspaceMarkup}</div>`), path, true);
    const filePath = resolve(outputRoot, `${path.slice(1)}/index.html`);
    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(filePath, privateHtml, 'utf8');
  }
  const notFoundPath = '/404';
  const notFoundMarkup = renderToString(React.createElement(PublicSite, { path: notFoundPath }));
  const notFoundHtml = applyMetadata(
    template.replace('<div id="root"></div>', `<div id="root">${notFoundMarkup}</div>`),
    notFoundPath,
  );
  await writeFile(resolve(outputRoot, '404.html'), notFoundHtml, 'utf8');
} finally {
  await server.close();
}
