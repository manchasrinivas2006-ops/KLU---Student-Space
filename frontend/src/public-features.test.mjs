import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { adsAllowedAtOrigin, createAdSenseConfig } from './adsense-config.mjs';
import {
  buildRobots, buildSitemap, buildStructuredData, isPublicRoute, pageMetadata, PUBLIC_PAGES, PUBLIC_PATHS, publicOrigin, seoMetadata,
} from './public-routes.mjs';
import {
  calculateWeightedMarks, formatPublicScore, publicAttendance, publicRecovery, publicWeightedAttendance,
} from './public-calculations.mjs';

const sourcePath = (name) => fileURLToPath(new URL(name, import.meta.url));

test('all requested public routes have unique, useful SEO metadata', () => {
  assert.deepEqual(PUBLIC_PATHS, [
    '/', '/kl-timetable', '/kl-internals-calculator', '/kl-attendance-calculator',
    '/kl-ltps-calculator', '/kl-period-timings', '/about', '/contact', '/privacy-policy',
    '/terms-and-conditions', '/disclaimer', '/faq', '/guides', '/tools',
  ]);
  const titles = PUBLIC_PATHS.map((path) => seoMetadata(path).title);
  const descriptions = PUBLIC_PATHS.map((path) => seoMetadata(path).description);
  assert.equal(new Set(titles).size, titles.length);
  assert.equal(new Set(descriptions).size, descriptions.length);
  for (const path of PUBLIC_PATHS) {
    assert.equal(isPublicRoute(path), true);
    assert.ok(seoMetadata(path).description.length > 50);
  }
  assert.equal(isPublicRoute('/app'), false);
  assert.equal(seoMetadata('/private-records').notFound, true);
  assert.equal(isPublicRoute('/kl-sgpa-calculator'), false);
  assert.equal(isPublicRoute('/kl-cgpa-calculator'), false);
  assert.deepEqual(Object.keys(PUBLIC_PAGES), PUBLIC_PATHS);
  assert.equal(seoMetadata('/').title, 'KL Timetable, Internals & Attendance Calculator | KLU ST');
});

test('sitemap and robots output list public paths and exclude the private app', () => {
  const sitemap = buildSitemap('https://students.example.org');
  const robots = buildRobots('https://students.example.org');
  assert.match(sitemap, /https:\/\/students\.example\.org\/privacy-policy/);
  assert.match(sitemap, /https:\/\/students\.example\.org\/tools/);
  for (const path of PUBLIC_PATHS) {
    assert.ok(sitemap.includes(`https://students.example.org${path === '/' ? '/' : path}`));
  }
  assert.doesNotMatch(sitemap, /\/app(?:<\/loc>|\/)/);
  assert.doesNotMatch(sitemap, /localhost|127\.0\.0\.1|api\//);
  assert.match(robots, /Disallow: \/api\//);
  assert.doesNotMatch(robots, /Disallow: \/app/);
  assert.match(robots, /Sitemap: https:\/\/students\.example\.org\/sitemap\.xml/);
  assert.throws(() => publicOrigin('http://insecure.example.org'), /HTTPS origin/);
  assert.throws(() => publicOrigin('https://example.org/path'), /without a path/);
});

test('canonical and social metadata use only the configured HTTPS origin', () => {
  const metadata = pageMetadata('/kl-timetable', 'https://students.example.org');
  assert.equal(metadata.canonical, 'https://students.example.org/kl-timetable');
  assert.equal(metadata.openGraphUrl, metadata.canonical);
  assert.equal(metadata.robots, 'index, follow');
  assert.equal(pageMetadata('/app', 'https://students.example.org').canonical, '');
  assert.equal(pageMetadata('/unknown', 'https://students.example.org').robots, 'noindex, nofollow');
  assert.throws(() => pageMetadata('/', 'http://localhost:5173'), /HTTPS origin/);
});

test('JSON-LD describes the visible application and guide articles without fabricated claims', () => {
  const home = buildStructuredData('/', 'https://students.example.org');
  const homeTypes = home['@graph'].map((node) => node['@type']);
  assert.ok(homeTypes.includes('WebSite'));
  assert.ok(homeTypes.includes('WebApplication'));
  assert.doesNotMatch(JSON.stringify(home), /AggregateRating|Review|award|university endorsement/i);

  const guides = buildStructuredData('/guides', 'https://students.example.org', [
    { id: 'attendance', title: 'Attendance planning', paragraphs: ['Use current official rules.'] },
  ]);
  assert.ok(guides['@graph'].some((node) => node['@type'] === 'BreadcrumbList'));
  assert.ok(guides['@graph'].some((node) => node['@type'] === 'Article'
    && node.url === 'https://students.example.org/guides#attendance'));
  assert.equal(buildStructuredData('/', ''), null);
});

test('AdSense stays disabled without approval, real IDs, and a certified CMP gate', () => {
  assert.equal(createAdSenseConfig().enabled, false);
  const publisher = {
    VITE_ADSENSE_ENABLED: 'true',
    VITE_ADSENSE_CLIENT_ID: 'ca-pub-1234567890123456',
    VITE_ADSENSE_PUBLIC_SLOT_ID: '9876543210',
  };
  assert.equal(createAdSenseConfig(publisher).enabled, false);
  assert.equal(createAdSenseConfig({ ...publisher, VITE_ADSENSE_CMP_READY: 'true' }).enabled, true);
  assert.equal(createAdSenseConfig({ ...publisher, VITE_ADSENSE_CMP_READY: 'true', VITE_ADSENSE_CLIENT_ID: 'ca-pub-placeholder' }).enabled, false);
  assert.throws(() => createAdSenseConfig({ VITE_ADSENSE_VERIFICATION_CODE: '<script>bad</script>' }), /genuine ca-pub ID/);
  assert.equal(adsAllowedAtOrigin('https://students.example.org', 'https://students.example.org'), true);
  assert.equal(adsAllowedAtOrigin('https://students.example.org', 'https://elsewhere.example.org'), false);
  assert.equal(adsAllowedAtOrigin('https://students.example.org', 'http://127.0.0.1:5173'), false);
});

test('manual attendance and recovery tools use the existing exact attendance calculations', () => {
  const result = publicAttendance('8', '10', '85');
  assert.equal(formatPublicScore(result.percentage), '80.00');
  assert.equal(result.needed, 4n);
  const recovery = publicRecovery('8', '10', '85', '8', '', '');
  assert.equal(recovery.needed, 4n);
  assert.equal(recovery.attainable, true);
  assert.equal(publicAttendance('11', '10', '85'), null);
});

test('manual LTPS and weighted mark calculators produce expected contributions', () => {
  const result = publicWeightedAttendance({
    Lecture: { attended: '8', conducted: '10' },
    Tutorial: { attended: '1', conducted: '2' },
    Practical: { attended: '3', conducted: '4' },
    Skill: { attended: '3', conducted: '4' },
  }, '75', 'standard-ltps');
  assert.equal(formatPublicScore(result.percentage), '77.78');
  assert.equal(formatPublicScore(calculateWeightedMarks('18', '20', '10')), '9.00');
  assert.equal(calculateWeightedMarks('21', '20', '10'), null);
  assert.equal(calculateWeightedMarks('5', '0', '10'), null);
});

test('public bundle boundaries keep private ERP code out of the public app entry and ads out of private modules', async () => {
  const [entry, publicPage, privatePage, adCode] = await Promise.all([
    readFile(sourcePath('./main.jsx'), 'utf8'),
    readFile(sourcePath('./PublicSite.jsx'), 'utf8'),
    readFile(sourcePath('./PrivateApp.jsx'), 'utf8'),
    readFile(sourcePath('./AdSense.jsx'), 'utf8'),
  ]);
  assert.match(entry, /import\('\.\/PrivateApp\.jsx'\)/);
  assert.match(entry, /import\('\.\/PublicSite\.jsx'\)/);
  assert.doesNotMatch(publicPage, /api-contract\.json|from ['"]\.\/api\.mjs|PrivateApp\.jsx/);
  assert.doesNotMatch(privatePage, /AdSense\.jsx|adsbygoogle|googlesyndication/);
  assert.match(adCode, /consent === 'ads'/);
  assert.match(adCode, /IntersectionObserver/);
  assert.doesNotMatch(adCode, /student_id|attendance|academic_year|session_cookie/i);
});

test('hosted and local sign-in share the layout and dashboard without sharing credential fields', async () => {
  const [site, hosted, local] = await Promise.all([
    readFile(sourcePath('./PublicSite.jsx'), 'utf8'),
    readFile(sourcePath('./PublicWorkspace.jsx'), 'utf8'),
    readFile(sourcePath('./PrivateApp.jsx'), 'utf8'),
  ]);
  assert.match(site, /href="\/app">Student Workspace</);
  for (const page of [hosted, local]) {
    assert.match(page, /<SignInLayout\b/);
    assert.match(page, /<Dashboard\b/);
  }
  assert.match(hosted, /Sign in to official ERP/);
  assert.match(hosted, /API\.officialErp\.path/);
  assert.doesNotMatch(hosted, /ApprovedSignIn|type="password"|API\.login\b/);
});

test('ERP sign-in exposes stage progress and the hosted cold-start state', async () => {
  const [entry, signIn, app, dashboard] = await Promise.all([
    readFile(sourcePath('./main.jsx'), 'utf8'),
    readFile(sourcePath('./ApprovedSignIn.jsx'), 'utf8'),
    readFile(sourcePath('./PrivateApp.jsx'), 'utf8'),
    readFile(sourcePath('./Dashboard.jsx'), 'utf8'),
  ]);
  assert.match(entry, /Server is waking up/);
  assert.match(signIn, /Signing in\.\.\./);
  assert.match(app, /Loading semesters\.\.\./);
  assert.match(dashboard, /Fetching marks\.\.\./);
});

test('public policy states independent status, local tool handling, and advertising choices', async () => {
  const page = await readFile(sourcePath('./PublicSite.jsx'), 'utf8');
  assert.match(page, /not operated, endorsed or authorized by KL University/i);
  assert.match(page, /do not submit those values to an application API/i);
  assert.match(page, /Google-certified consent management platform/i);
  assert.match(page, /no verified public support email/i);
});

test('search landing pages use supported app behavior and link to local tools', async () => {
  const [site, landingPages, timingSource, timetable] = await Promise.all([
    readFile(sourcePath('./PublicSite.jsx'), 'utf8'),
    readFile(sourcePath('./PublicLandingPages.jsx'), 'utf8'),
    readFile(sourcePath('./campus-period-patterns.mjs'), 'utf8'),
    readFile(sourcePath('./timetable.mjs'), 'utf8'),
  ]);
  assert.match(site, /Your Smart Student Companion for KL University/);
  assert.match(site, /guide-source/);
  for (const route of ['/kl-timetable', '/kl-internals-calculator', '/kl-attendance-calculator', '/kl-ltps-calculator', '/kl-period-timings']) {
    assert.ok(landingPages.includes(route));
    assert.ok(site.includes(route));
  }
  assert.match(landingPages, /not verified university rules/i);
  assert.match(landingPages, /KLVZA_TIMING_PATTERNS/);
  assert.match(timingSource, /period6AfterLunch/);
  assert.match(timetable, /campus-period-patterns\.mjs/);
  assert.match(landingPages, /does not publish student timetables/i);
});
