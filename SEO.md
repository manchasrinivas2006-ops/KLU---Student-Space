# KLU ST public-site SEO

This plan is for the public, independent KLU ST student site. Search visibility is not guaranteed; rankings and indexing depend on the deployed site, useful content, competition, and search-engine evaluation. Do not describe KLU ST as the official KL University ERP or imply university endorsement.

## Search intent map

| Public page | Main search intent |
| --- | --- |
| `/` | KLU ST, KL student space, KL timetable, internals and attendance tools |
| `/kl-timetable` | KL timetable, KLU timetable, KL University timetable, weekly timetable and upcoming classes |
| `/kl-internals-calculator` | KL internals calculator, KLU internals calculator and weighted marks |
| `/kl-attendance-calculator` | KL attendance calculator, attendance percentage, 85% target and recovery |
| `/kl-ltps-calculator` | KL LTPS attendance calculator and weighted attendance |
| `/kl-period-timings` | KL University class timings, period timings and campus schedule |
| `/guides` | KL University academic guides, attendance, provisional marks and evaluation plans |
| `/tools` | KL University student calculators, study timetable and exam preparation tools |
| `/about`, `/contact` and policy pages | Project identity, contact, privacy and service limits |

Use related search phrases in headings or explanations only when the page genuinely answers that intent. Do not create spelling-variant doorway pages, hidden text, repetitive keyword blocks, or metadata unsupported by visible content. No standalone SGPA or CGPA calculator is advertised because the applicable grading schemes have not been verified and those calculators are not implemented.

## Technical setup

1. The production build reads `VITE_PUBLIC_SITE_URL` from `frontend/.env.production`, which sets the canonical origin to `https://klu-student-space.manchasrinivas2006.workers.dev`. For another deployment, set its exact HTTPS origin as a build variable. This value supplies canonical links, Open Graph URLs, sitemap entries, and structured data.
2. Set `VITE_GOOGLE_SITE_VERIFICATION` only to the token supplied in the Google Search Console HTML-tag verification flow. Do not use a sample token. Alternatively, verify a Domain property with the DNS TXT record Google supplies; that method does not require the meta-tag variable.
3. Run the production build and inspect the generated route HTML. Confirm titles, descriptions, canonical URLs, robots directives, social metadata, and JSON-LD contain the deployed host, not localhost.
4. Deploy the contents of `frontend/dist` to an HTTPS static host. Configure that host to serve each generated route directory and to return `404.html` with an HTTP 404 status for unknown paths. Vite preview applies the same not-found status locally.
5. After DNS and TLS work, add the site as a Search Console property, complete Google's verification flow, and submit `https://your-domain.example/sitemap.xml`. Inspect important public URLs and request indexing where appropriate. A submitted sitemap is a discovery hint, not a guarantee of indexing.
6. Keep `/app` out of the sitemap and preserve its `noindex, nofollow` response. The private ERP API remains protected by authentication; `robots.txt` is not an access-control mechanism.

Sitemap generation is skipped unless a valid public HTTPS origin is configured. No inaccurate `lastmod` values are emitted. Public SEO routes are prerendered; private ERP data is never included in the generated HTML.

## Ethical visibility improvements

- Publish practical, original student explanations and keep every university-specific policy statement tied to a current official source for the student's cohort, campus, course, and academic year.
- Keep public calculators transparent about formulas and assumptions. Label app-configured values as estimates rather than university policy.
- Link related guides and tools with descriptive text and maintain working navigation.
- Share genuinely useful resources in relevant student communities without spamming or pretending to represent the university.
- Earn links through useful content and voluntary student referrals. Do not buy backlinks, automate clicks, fake traffic, cloak content, or post spam.
- Review Search Console queries, indexing reports, and Core Web Vitals after the real domain is deployed. Update content when its source or assumptions change; do not make unsupported ranking claims.

## Performance and privacy checks

Measure the deployed site using Lighthouse or PageSpeed Insights on representative mobile and desktop runs. Record the date, URL, device profile, and actual LCP, INP (or the lab proxy reported), and CLS results; do not publish target values as if they were measured results. Keep third-party advertising disabled until genuine publisher configuration, Google approval, and any required certified consent platform are in place. Never send ERP data or manually entered academic values to advertising or analytics parameters.
