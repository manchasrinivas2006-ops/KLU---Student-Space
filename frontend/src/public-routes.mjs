export const PUBLIC_PAGES = Object.freeze({
  '/': {
    title: 'KL Timetable, Internals & Attendance Calculator | KLU ST',
    description: 'Manage your KL University timetable, calculate internal marks, track LTPS attendance and view upcoming classes with KLU ST, your independent student companion.',
    breadcrumb: 'Home',
  },
  '/kl-timetable': {
    title: 'KL University Timetable & Class Schedule | KLU ST',
    description: 'Learn how the private KLU ST timetable presents your authenticated KL University weekly schedule, current class and upcoming classes without publishing student timetables.',
    breadcrumb: 'KL timetable',
  },
  '/kl-internals-calculator': {
    title: 'KL Internals Calculator & Weighted Marks | KLU ST',
    description: 'Estimate KL University internal marks from values you enter locally. Understand weighted marks, evaluation plans and provisional results without sharing ERP credentials.',
    breadcrumb: 'Internals calculator',
  },
  '/kl-attendance-calculator': {
    title: 'KL Attendance Calculator & 85% Target | KLU ST',
    description: 'Calculate an estimated attendance percentage and recovery plan from manual class counts. Choose an 85% target or another target; verify official KL University rules separately.',
    breadcrumb: 'Attendance calculator',
  },
  '/kl-ltps-calculator': {
    title: 'KL LTPS Weighted Attendance Calculator | KLU ST',
    description: 'Explore a manual LTPS attendance estimate using the application-configured lecture, tutorial, practical and skill weights. These estimates are not official university policy.',
    breadcrumb: 'LTPS calculator',
  },
  '/kl-period-timings': {
    title: 'KL University Class Timings & Period Schedule | KLU ST',
    description: 'Understand how configured campus period timings, breaks and continuous classes affect the KLU ST timetable. Confirm the current schedule through official university information.',
    breadcrumb: 'Period timings',
  },
  '/about': {
    title: 'About KLU ST — Independent student space',
    description: 'Learn what KLU ST does, how it is operated, and why it is independent from KL University.',
    breadcrumb: 'About',
  },
  '/contact': {
    title: 'Contact — KLU ST',
    description: 'Contact and privacy guidance for users of the independent KLU ST student application.',
    breadcrumb: 'Contact',
  },
  '/privacy-policy': {
    title: 'Privacy policy — KLU ST',
    description: 'How KLU ST handles manual calculator inputs, browser preferences, ERP sessions, and optional advertising.',
    breadcrumb: 'Privacy policy',
  },
  '/terms-and-conditions': {
    title: 'Terms and conditions — KLU ST',
    description: 'Terms for using KLU ST, its educational calculators, public guides, and optional ERP features.',
    breadcrumb: 'Terms and conditions',
  },
  '/disclaimer': {
    title: 'Disclaimer — KLU ST',
    description: 'Important limits on KLU ST academic estimates, timetable information, and independent status.',
    breadcrumb: 'Disclaimer',
  },
  '/faq': {
    title: 'Frequently asked questions — KLU ST',
    description: 'Answers about KLU ST, ERP sign-in, academic estimates, privacy, and student tools.',
    breadcrumb: 'FAQ',
  },
  '/guides': {
    title: 'KL University Student Guides & Academic Resources | KLU ST',
    description: 'Original student guides to KL timetable planning, internal marks, attendance, class timings, evaluation plans and semester study strategies.',
    breadcrumb: 'Student guides',
  },
  '/tools': {
    title: 'KL University Student Tools & Calculators | KLU ST',
    description: 'Use free, local attendance, weighted LTPS, marks, recovery, study timetable and exam preparation calculators for student planning.',
    breadcrumb: 'Student tools',
  },
});

export const PUBLIC_PATHS = Object.freeze(Object.keys(PUBLIC_PAGES));
export const PRIVATE_PATHS = Object.freeze(['/app']);

export function normalizePath(path) {
  const clean = String(path ?? '/').split(/[?#]/, 1)[0].replace(/\/+$/, '');
  return clean || '/';
}

export function isPublicRoute(path) {
  return Object.hasOwn(PUBLIC_PAGES, normalizePath(path));
}

export function publicOrigin(value, setting = 'VITE_PUBLIC_SITE_URL') {
  const text = String(value ?? '').trim();
  if (!text) return '';
  let url;
  try { url = new URL(text); } catch { throw new Error(`${setting} must be a valid HTTPS origin.`); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash
    || !['', '/'].includes(url.pathname)) {
    throw new Error(`${setting} must be an HTTPS origin without a path, query, or fragment.`);
  }
  return url.origin;
}

export function buildRobots(origin = '') {
  const sitemap = origin ? `Sitemap: ${origin}/sitemap.xml\n` : '';
  return `User-agent: *\nAllow: /\nDisallow: /api/\n${sitemap}`;
}

export function buildSitemap(origin) {
  const base = publicOrigin(origin);
  if (!base) throw new Error('A public HTTPS origin is required to build the sitemap.');
  const entries = PUBLIC_PATHS.map((path) => {
    const loc = `${base}${path === '/' ? '/' : path}`;
    return `  <url><loc>${loc}</loc></url>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
}

export function seoMetadata(path) {
  return PUBLIC_PAGES[normalizePath(path)] ?? {
    title: 'Page not found · KLU ST',
    description: 'The requested public KLU ST page could not be found.',
    breadcrumb: 'Not found',
    notFound: true,
  };
}

export function pageMetadata(path, siteUrl = '') {
  const route = normalizePath(path);
  const metadata = seoMetadata(route);
  const origin = publicOrigin(siteUrl);
  const canonical = origin && !metadata.notFound
    ? `${origin}${route === '/' ? '/' : route}`
    : '';
  return {
    ...metadata,
    robots: metadata.notFound ? 'noindex, nofollow' : 'index, follow',
    canonical,
    openGraphUrl: canonical,
    openGraphImage: origin ? `${origin}/og-cover.svg` : '/og-cover.svg',
    openGraphImageAlt: 'Midnight Aurora student productivity dashboard preview',
  };
}

export function buildStructuredData(path, siteUrl, guideArticles = []) {
  const origin = publicOrigin(siteUrl);
  if (!origin) return null;
  const route = normalizePath(path);
  const metadata = seoMetadata(route);
  if (metadata.notFound) return null;

  const url = `${origin}${route === '/' ? '/' : route}`;
  const websiteId = `${origin}/#website`;
  const webPage = {
    '@type': 'WebPage',
    '@id': `${url}#webpage`,
    url,
    name: metadata.title,
    description: metadata.description,
    inLanguage: 'en',
    isPartOf: { '@id': websiteId },
  };
  const graph = [webPage];

  if (route === '/') {
    graph.push(
      {
        '@type': 'WebSite',
        '@id': websiteId,
        url: `${origin}/`,
        name: 'KLU ST — Student Space',
        description: metadata.description,
        inLanguage: 'en',
      },
      {
        '@type': 'WebApplication',
        '@id': `${origin}/#application`,
        url: `${origin}/`,
        name: 'KLU ST — Student Space',
        description: 'An independent student productivity application with private timetable views and public manual planning tools.',
        applicationCategory: 'EducationalApplication',
        operatingSystem: 'Web browser',
      },
    );
  } else {
    graph.push({
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
        { '@type': 'ListItem', position: 2, name: metadata.breadcrumb, item: url },
      ],
    });
  }

  if (route === '/guides' && guideArticles.length) {
    const articles = guideArticles.map((article) => ({
      '@type': 'Article',
      '@id': `${url}#${article.id}`,
      headline: article.title,
      description: article.paragraphs?.[0] ?? metadata.description,
      inLanguage: 'en',
      mainEntityOfPage: url,
      url: `${url}#${article.id}`,
    }));
    webPage.mainEntity = {
      '@type': 'ItemList',
      itemListElement: articles.map((article, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        item: { '@id': article['@id'] },
      })),
    };
    graph.push(...articles);
  }

  return { '@context': 'https://schema.org', '@graph': graph };
}

export function updatePublicMetadata(path, siteUrl = '', searchVerification = '', adsVerification = '') {
  const metadata = pageMetadata(path, siteUrl);
  document.title = metadata.title;
  setMeta('name', 'description', metadata.description);
  setMeta('name', 'robots', metadata.robots);
  setMeta('property', 'og:type', 'website');
  setMeta('property', 'og:title', metadata.title);
  setMeta('property', 'og:description', metadata.description);
  setMeta('property', 'og:image', metadata.openGraphImage);
  setMeta('property', 'og:image:alt', metadata.openGraphImageAlt);
  setMeta('property', 'og:url', metadata.openGraphUrl);
  setMeta('name', 'twitter:card', 'summary_large_image');
  setMeta('name', 'twitter:title', metadata.title);
  setMeta('name', 'twitter:description', metadata.description);
  setMeta('name', 'twitter:image', metadata.openGraphImage);
  setMeta('name', 'google-site-verification', searchVerification);
  setMeta('name', 'google-adsense-account', adsVerification);

  const canonical = document.querySelector('link[rel="canonical"]') ?? document.createElement('link');
  canonical.rel = 'canonical';
  if (metadata.canonical) {
    canonical.href = metadata.canonical;
    document.head.append(canonical);
  } else canonical.remove();
}

function setMeta(attribute, key, content) {
  const selector = `meta[${attribute}="${key}"]`;
  const meta = document.querySelector(selector) ?? document.createElement('meta');
  if (!content) {
    meta.remove();
    return;
  }
  meta.setAttribute(attribute, key);
  meta.content = content;
  document.head.append(meta);
}
