# KLU ST — Student Space

KLU ST includes public calculators and guides and a shared student dashboard. **Student Workspace** opens `/app` in both deployments. The default Render page links to the official university ERP and offers browser-only record import or entry. Render can show the same-page ERP form with an explicitly enabled, university-authorized provider. The local launcher starts with ERP disabled until an authorized adapter is configured.

When configured, each browser profile gets its own ERP adapter and session. FastAPI uses a random HttpOnly, SameSite cookie to associate API calls with that session. Session activity extends the 30-minute idle limit, and each session has a four-hour maximum lifetime. Background status polling leaves both limits in effect. Logout, expiry, and server shutdown close the adapter. On a shared browser profile, log out before another student signs in. The app keeps returned marks in React state.

## Start on Windows

Install Python 3.11 or later and Node.js 22.12 or later in a supported Vite Node.js release line. Run the initial setup from the project root in PowerShell. [Vite requirements](https://vite.dev/guide/#scaffolding-your-first-vite-project)

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m playwright install chromium
npm.cmd --prefix frontend ci
```

Start both local services from that terminal.

```powershell
.\start.bat
```

Open `http://127.0.0.1:5173/`. The public landing page and tools are available without ERP sign-in. Open `http://127.0.0.1:5173/app` for the private ERP sign-in and dashboard. The launcher starts FastAPI from the active `.venv`, verifies the API contract version and checks that the authenticated internals, attendance, and timetable routes are registered before starting Vite. Startup failures are reported without printing backend logs. Press Ctrl+C in the launcher terminal to stop both services. Vite forwards `/api` from `127.0.0.1:5173` to FastAPI at `127.0.0.1:8000`.

On Linux, run `python3 -m venv .venv`, then use `.venv/bin/python -m pip install -r requirements.txt`, `npm --prefix frontend ci`, and `.venv/bin/python dev.py`. For approved ERP use or local browser tests, also install Chromium and its system libraries with `.venv/bin/python -m playwright install --with-deps chromium`. On Windows, the Chromium install in the setup above is needed for approved ERP use and browser tests. [Playwright browser installation](https://playwright.dev/python/docs/browsers)

The local frontend and FastAPI share the route/method contract in `frontend/src/api-contract.json`. `/api/status` reports the contract version; if a frontend detects an older backend, it blocks academic requests and asks for a controlled restart rather than showing a misleading connected dashboard. A restart ends in-memory ERP sessions, so do not stop an active session until its owner is ready to sign in again.

Opening `/api/status` directly in the address bar returns `403` with `Use the local KL ERP application.` The API requires `X-KL-ERP-Local: 1` and rejects requests carrying an `Origin` other than `http://127.0.0.1:5173` or `http://localhost:5173`. The React client supplies the header. To check the API through Vite from PowerShell, use the same header.

```powershell
curl.exe -i -H 'X-KL-ERP-Local: 1' http://127.0.0.1:5173/api/status
```

## Test with an approved provider

1. Open the app with the approved adapter configured. Confirm it displays a genuine CAPTCHA in the same-page form and that **Refresh CAPTCHA** replaces the challenge.
2. Enter your student ID, ERP password, and verification code, then click **Sign in to ERP**. If your account requires MFA, enter the university MFA code with your password and the current CAPTCHA.
3. On initial filter loading, the dashboard prefers the latest academic year offered by ERP and its **Odd Sem** option when available, using ERP's actual option values. You can change either selection before loading academic data. Open **Internals** or **Attendance** to compare the records with your ERP account.
4. Check rejected or expired challenges, logout, and isolation between two browser profiles. Confirm logout and expiry clear the previous results and require valid authentication before another fetch.

The browser adapter checks the academic year and semester in the ERP course rows, then uses the same read-only requests as ERP's evaluation dialogs. The signed-in page loads details from its own origin in batches of three. ERP shows raw **Total Marks** next to **Max Marks** and reports **Weighted Marks** separately. The app displays the raw score under **Obtained marks**. It also accepts explicitly labeled obtained marks and dynamically extracts question/CO columns. If ERP has not finalized totals, nonnegative question marks can produce a provisional raw total; weighted estimates require a verified component maximum and weightage from the matching plan. Negative sentinels, missing values, ambiguous rows and unsupported scoring rules are never guessed. Detected course pagination returns an error to avoid displaying a partial result as the full period.

`POST /api/internals` returns a JSON array with `course_code`, `course_name`, `assessment_name`, `maximum_marks`, `obtained_marks`, and `question_marks`. Marks are strings so ERP's displayed values remain intact. Missing optional fields are `null`.

## Academic dashboard

- **Today** shows a current or next class when campus timings and teaching dates are available. Otherwise it shows classes by period from the verified weekly pattern, including the next weekday in that pattern when the current weekday has no classes.
- **Weekly timetable** submits the authenticated Student Timetable Search using the selected academic period. It uses all period headings in the ERP grid and groups identical consecutive periods. Class times can come from a verified campus timetable configuration.
- **Internals** shows published ERP weighted scores immediately. Course handouts load separately. Estimates use verified maxima and weights, keep genuine zeros, and exclude negative sentinel marks. An explicitly named average, best-of, or alternative-question rule runs only when its inputs can be matched unambiguously. **Copy summary** and **Print / Save PDF** export the course totals.
- **Attendance** loads the authenticated Attendance Register, including paginated results, then groups the records by course and LTPS component. Subject and overall estimates divide weighted attended classes by weighted conducted classes. Component counts, ERP percentages, and Tcbr are available in **View Attendance Details**. **Plan Attendance** can model all four components together. The default planning target is 85%.
- **Profile** reads Current Department, Campus, and Regulation from the authenticated ERP profile. These fields load separately from sign-in and identify the configured attendance policy.
- **Settings** includes light/dark appearance and the attendance goal. The command palette opens with Ctrl+K; Alt+1 through Alt+4 navigate the primary pages.

The dashboard requests `/api/dashboard/internals`, `/api/attendance`, and `/api/timetable` independently using the selected academic year, semester, and signed-in session. After internal marks arrive, `/api/dashboard/evaluation-plans` retrieves course handouts with the same ERP session. Timetable and Attendance Register searches run on dedicated pages within the session's browser context. Report readers validate the selected period and result layout. Linked handouts use HTML or text-based PDF tables.

The browser adapter keeps a 30-second, session-scoped in-memory cache for fetched marks and rechecks ERP sign-in before serving cached data. Refresh refetches the requested report. Switching periods, logout, expiry, and server shutdown clear the academic caches. Backend `KLU_PERF` entries report only fixed stage names and elapsed milliseconds for browser launch, CAPTCHA fetch, login submit, post-login navigation, year/semester options, and marks fetch; they do not include credentials, cookies, or request data.

Attendance policy selection in `frontend/src/attendance-policy.mjs` uses L/T/P/S weights of 1/1/0.50/0.25 only when both KLVZA and the exact CSE-1 department are positively identified. All other profiles, including unknown or missing departments and any regulation, use the standard 1/0.25/0.50/0.25 weights. These are application-configured estimates, not independently verified university policy. For timetable-based plans, verified teaching dates are required. When the attendance-unit convention has yet to be verified, the planner asks how many ERP attendance units the selected class represents.

If you already have Phase 1 running, the updated frontend can still fetch marks through its earlier API. The Phase 2 sources become available after the launcher is restarted. Restarting the backend ends its in-memory sessions.

### Adjust for the authenticated ERP page

If the approved integration provides an authenticated ERP page, the existing reader accepts optional PowerShell environment variables with exact CSS selectors from that page. Set them with `$env:VARIABLE = 'your CSS selector'` before starting the backend.

| Variables | Target |
| --- | --- |
| `KL_ERP_COURSES_SELECTOR`, `KL_ERP_INTERNALS_SELECTOR` | Navigation controls |
| `KL_ERP_INTERNALS_PAGE_SELECTOR` | A visible element unique to the Internals view |
| `KL_ERP_YEAR_SELECTOR`, `KL_ERP_SEMESTER_SELECTOR` | Native `<select>` elements |
| `KL_ERP_SEARCH_SELECTOR`, `KL_ERP_RESULTS_SELECTOR` | Search button and its result area |
| `KL_ERP_ACCOUNT_MENU_SELECTOR`, `KL_ERP_LOGOUT_SELECTOR` | Account menu and ERP sign-out control |
| `KL_ERP_REGISTRATION_LINK_SELECTOR`, `KL_ERP_HANDOUTS_LINK_SELECTOR`, `KL_ERP_ATTENDANCE_LINK_SELECTOR` | Visible ERP links for the student's reports |
| `KL_ERP_REGISTRATION_MENU_SELECTOR`, `KL_ERP_HANDOUTS_MENU_SELECTOR`, `KL_ERP_ATTENDANCE_MENU_SELECTOR` | Optional collapsed menu controls with `aria-expanded="false"` |
| `KL_ERP_STUDENT_NAME_SELECTOR` | A visible profile element containing the signed-in student's display name |

Set selectors for report tables or their containing element with `KL_ERP_<VIEW>_RESULTS_SELECTOR`. Reports with period filters also accept `KL_ERP_<VIEW>_YEAR_SELECTOR`, `KL_ERP_<VIEW>_SEMESTER_SELECTOR`, and `KL_ERP_<VIEW>_SEARCH_SELECTOR`, where `<VIEW>` is `REGISTRATION`, `HANDOUTS`, `ATTENDANCE`, or `TIMETABLE`.

For verified campus timings, set `KL_ERP_TIMETABLE_CAMPUS_SELECTOR` to an authenticated ERP campus label and `KL_ERP_TIMETABLE_CONFIG` to a JSON object keyed by that display text. Each campus entry specifies a `source` and `periods` keyed by period number with `["HH:MM", "HH:MM"]` start and end times. The optional `calendars` object uses the ERP labels in the format `Academic year | Semester` with `starts_on`, `ends_on`, and an `exceptions` array of ISO teaching exception dates. Enter calendar dates only when they apply to the students served by the configured campus entry.

For KLVZA profiles, the frontend also has a user-configured daily timing pattern in `frontend/src/timetable.mjs`. It selects the period-6 lunch, standalone period-6, or continuous period-5/6 pattern from each actual ERP weekday schedule. ERP-supplied times take precedence; unmapped periods remain displayed by period number. Without a verified academic calendar, future schedule dates are presented as expected from the weekly timetable.

Keep passwords, CAPTCHA answers, MFA codes, cookies, and student records out of issue reports and selector settings.

## University-approved integration

Use the following PowerShell settings once KL University has authorized this app to relay login to its ERP and use an authenticated Playwright context. The submission URL matches the current public ERP form's POST action.

```powershell
$env:KL_ERP_APPROVED_LOGIN_ORIGIN = 'https://newerp.kluniversity.in'
$env:KL_ERP_APPROVED_SUBMIT_URL = 'https://newerp.kluniversity.in/index.php?r=site%2Flogin'
$env:KL_ERP_APPROVED_ADAPTER_FACTORY = 'backend.klu_provider:create_provider'
.\start.bat
```

`GET /api/status` names missing or invalid configuration. The API requires `X-KL-ERP-Local: 1`. The loopback backend loads the ERP login HTML, checks its action against `KL_ERP_APPROVED_SUBMIT_URL`, and uses the same in-memory ERP cookie jar for the CAPTCHA, refresh, MFA requirement check, and credential submission. The app relays the PNG to the browser without caching and limits each challenge to five minutes locally. ERP may expire it sooner.

- `POST /api/connect` opens a challenge and sets the opaque local session cookie. `GET /api/captcha` serves the current image with that cookie and the `X-KL-ERP-Challenge` header. `POST /api/login/refresh` replaces the challenge.
- `POST /api/login` accepts the user-entered credentials for that challenge. The backend keeps secrets in memory during the request. The ERP evaluates the CAPTCHA and MFA code. The adapter passes the authenticated session to the existing browser reader, which verifies the signed-in page before the app serves filters or marks.
- `POST /api/logout` clears the local session and asks the reader to sign out of ERP when authenticated. Server shutdown and session expiry release the associated resources.

Other university-approved adapters can still use the direct browser submission contract in `create_app`. That flow requires credentialed CORS for the configured submission and image URLs.

### Approval required for live data on Render

Enable the Render relay only when the university has authorized this hosted service to handle ERP sign-in and retrieve student records. The opt-in uses the same KL provider, genuine CAPTCHA, MFA, and approved submission URL as the local flow. The official ERP link and browser-only import remain available by default.

## Verification

| Check | Status |
| --- | --- |
| Anonymous ERP requests | Initial and refreshed CAPTCHA images returned `200 image/png`. ERP's refresh endpoint returned `200 application/json`. |
| Mocked provider tests | Cover the cookie jar, parsed fields, refresh, sign-in responses, MFA, rate limits, and expiry. |
| Academic calculations | Unit tests cover proportional scoring, ERP weighted scores, zeros and unavailable results, exact attendance thresholds, and schedule limits. |
| Report workflows | Browser tests cover Search, paginated Attendance Register results, background ERP errors, question-wise fields, and ERP session expiry. |

Run the checks from the project root.

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests
npm.cmd --prefix frontend test
npm.cmd --prefix frontend run build:render
```

## Public website and deployment

The public routes are `/`, `/kl-timetable`, `/kl-internals-calculator`, `/kl-attendance-calculator`, `/kl-ltps-calculator`, `/kl-period-timings`, `/about`, `/contact`, `/privacy-policy`, `/terms-and-conditions`, `/disclaimer`, `/faq`, `/guides`, and `/tools`. The production build prerenders public pages with canonical and social metadata, JSON-LD, and breadcrumbs. It also generates `sitemap.xml`, `robots.txt`, and a custom `404.html`. The build writes `ads.txt` when AdSense is enabled with a valid publisher and slot. Vercel serves the prerendered frontend, including the `noindex, nofollow` sign-in page at `/app`, and rewrites same-origin `/api` requests to Render. When the authorized relay is unavailable, the workspace offers the official ERP sign-in and browser-only record import. `start.bat` serves the local sign-in through the Vite proxy.

### Deploy the single Render Web Service

1. Push the project changes to the GitHub branch linked to Render. In Render, create a **Blueprint** from that repository and branch using the root `render.yaml`. The Blueprint describes one free Python Web Service named `klu-student-space`. If that service already exists, confirm the Blueprint preview targets the existing service and apply it, or enter the equivalent settings below in the existing service's dashboard. [Render Blueprint setup](https://render.com/docs/infrastructure-as-code)
2. For manual setup, use the **Python 3** runtime and leave **Root Directory** blank so Render builds from the repository root. Set `PYTHON_VERSION=3.14.10`, `NODE_VERSION=24.22.1`, and `KL_ST_AUTH_STARTS_PER_MINUTE=120`. Set **Health Check Path** to `/health`.
3. Use the following build command. It installs the public server dependencies and builds the React frontend into `frontend/dist`.

```sh
if [ "${KL_ST_ENABLE_ERP_PROVIDER:-0}" = 1 ]; then
  python -m pip install -r requirements.txt &&
    python -m playwright install --only-shell chromium &&
    python -m backend.check_chromium
else
  python -m pip install -r requirements-render.txt
fi && npm --prefix frontend ci --include=dev && \
  VITE_PUBLIC_SITE_URL="${VITE_PUBLIC_SITE_URL:-$RENDER_EXTERNAL_URL}" npm --prefix frontend run build:render
```

Use this start command and deploy.

```sh
python -m backend.deployment
```

Render provides `PORT`, `RENDER`, `RENDER_EXTERNAL_HOSTNAME`, and `RENDER_EXTERNAL_URL`. The start command listens on `0.0.0.0:$PORT` and trusts Render's assigned hostname. The Render build retains a frontend bundle for direct requests. Set `VITE_PUBLIC_SITE_URL` to the production Vercel origin on Render too if its fallback pages should use the same canonical URLs. Use `KL_ST_TRUSTED_HOSTS` only for additional hostnames that send traffic directly to Render. The rewritten request uses the Render hostname for `Host`. [Render environment variables](https://render.com/docs/environment-variables)

FastAPI serves pages, assets and the public API on one origin. `/health` and `/api/health` return `{"status":"ok"}`. `/api/auth/erp` redirects to `https://newerp.kluniversity.in/`. The redirect has a rolling per-process request limit, configurable with `KL_ST_AUTH_STARTS_PER_MINUTE`, and returns `429` with `Retry-After` when it reaches the limit. The service uses one worker and leaves readiness checks outside the limit. Refreshing `/app`, `/tools`, or `/guides` serves the matching page. Unknown page URLs receive the site's 404 page, and unknown API paths receive a JSON 404.

Render terminates HTTPS and redirects HTTP requests at its edge. `/app` uses `Cache-Control: no-store` and a content security policy that blocks native form submissions and framing. The same-page form sends guarded same-origin requests through JavaScript. Provider startup logging is limited to `provider configured: yes` or `provider configured: no`. Uvicorn access logging is disabled. [Render TLS](https://render.com/docs/tls)

`requirements-render.txt` contains only the Python web dependencies and is used in the default mode. Node and npm run during the build. Keep `.venv`, `node_modules`, `frontend/dist`, credentials, sensitive `.env` files, and downloaded record exports out of Git.

#### Explicitly enable the hosted ERP relay

Set these values in the Render service environment after obtaining university authorization. Enter the same high-entropy value in both Render's `KL_ST_WORKER_PROXY_SECRET` and Vercel's `BACKEND_PROXY_SECRET`. `PLAYWRIGHT_BROWSERS_PATH=0` is supplied by the Blueprint and is required for the same browser installation path in a manual setup. `KL_ST_ENABLE_ERP_PROVIDER` defaults to off and is deliberately omitted from the Blueprint so a sync respects the operator's choice.

```dotenv
KL_ST_ENABLE_ERP_PROVIDER=1
KL_ST_ERP_ALLOWED_ORIGINS=https://klu-st-flow.vercel.app
KL_ST_WORKER_PROXY_SECRET=<same secret configured in Vercel>
KL_ERP_APPROVED_ADAPTER_FACTORY=backend.klu_provider:create_provider
KL_ERP_APPROVED_LOGIN_ORIGIN=https://newerp.kluniversity.in
KL_ERP_APPROVED_SUBMIT_URL=https://newerp.kluniversity.in/index.php?r=site%2Flogin
PLAYWRIGHT_BROWSERS_PATH=0
```

Save and rebuild before the next start. `KL_ST_ERP_ALLOWED_ORIGINS` must include `https://` followed by the hostname set in Vercel's `KL_ST_FRONTEND_HOST`. For multiple authorized Vercel deployments, add each configured hostname as an exact HTTPS origin in the comma-separated list. Edit the list in `render.yaml` when Render manages the service through the Blueprint. Each entry must have no wildcard, path, or trailing slash. If the opt-in or provider configuration is absent or invalid, the app reports `provider configured: no` and serves the official ERP link and import screen. Changing the flag to `0` and redeploying ends active hosted sessions.

The opt-in uses one worker and allows one active hosted ERP session at a time to bound Chromium memory on the free Render plan. Chromium is shared across sign-ins. Each student receives a fresh isolated context, which closes on logout or expiry. Render checks the shared secret and private HTTPS ingress before trusting Vercel's `X-Vercel-Forwarded-For` client address and configured `X-KL-ST-Frontend-Host`. Render checks that hostname against its allowlist. Guarded API requests require `X-KL-ERP-Local: 1`. Any browser `Origin` must match the configured hostname's HTTPS origin. Writes require it. Rate limits allow 20 CAPTCHA-related requests per IP per minute across connect, image and refresh, and five login requests per IP per minute. A limit returns `429` with `Retry-After`. Rate counters and sessions reset on restart.

### Deploy the Vercel frontend

1. In the Vercel project `klu-st-flow`, set **Root Directory** to `frontend`. Vercel reads `vercel.ts` from that directory during deployment. The file selects Vite, runs `npm run build`, and publishes `dist`. The `/api/:path*` rewrite sends API requests to the server-side Vercel Function in `api/index.mjs`, which proxies only the allowlisted API paths to `https://klu-student-space-a21l.onrender.com`. Top-level rewrites serve known prerendered pages, including `/app`, `/tools`, and `/guides`. Vercel serves the generated `404.html` for unknown pages. [Vercel project configuration](https://vercel.com/docs/project-configuration/vercel-ts) · [Vercel Node.js Functions](https://vercel.com/docs/functions/runtimes/node-js) · [Vercel custom error pages](https://vercel.com/docs/custom-error-pages)
2. In the Vercel **Production** environment, set `VITE_PUBLIC_SITE_URL=https://klu-st-flow.vercel.app` for canonical URLs and the sitemap. For the authorized ERP relay, set `KL_ST_FRONTEND_HOST=klu-st-flow.vercel.app` and set `BACKEND_PROXY_SECRET` as a Vercel **Secret** with the same value as Render's `KL_ST_WORKER_PROXY_SECRET`. The frontend host has no scheme, port, path, or wildcard. On Render, use `KL_ST_ERP_ALLOWED_ORIGINS=https://klu-st-flow.vercel.app`. Keep the proxy secret out of Git, `VITE_*` variables, `.env.production`, and command arguments. [Vercel environment variables](https://vercel.com/docs/environment-variables) · [Vercel Secret type](https://vercel.com/changelog/environment-variables-now-use-config-and-secret-types)
3. Deploy the updated backend on Render and create a Vercel Preview for the frontend. The Function reads `BACKEND_PROXY_SECRET` and `KL_ST_FRONTEND_HOST` only from its server-side runtime environment, overwrites client-supplied proxy headers, and sets `Cache-Control: no-store, private` on proxied API responses, including upstream errors. The secret is not embedded in generated Vercel configuration or public assets. Top-level `headers` disable API rewrite caching and set `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, and the CSP on the workspace URLs. Use the configured hostname for ERP sign-in. Each deployment uses its own configured hostname for the browser-origin check. Changing a project environment variable requires a new deployment. [Vercel environment variables](https://vercel.com/docs/environment-variables) · [Vercel external rewrite caching](https://vercel.com/changelog/vercels-cdn-now-respects-cache-control-headers-from-external-origins-by-default)
4. Check that the Preview deployment is **Ready** in Vercel, then run the probes below. Confirm `/api/health` and `/api/status` include `Cache-Control: no-store`. Refresh `/app` and `/app/` and confirm they return the workspace with its CSP, `Referrer-Policy: no-referrer`, and `Cache-Control: no-store`. Check that `/guides` refreshes and an unknown page returns the custom 404. Use `vercel curl` for a protected Preview. [Vercel CLI request checks](https://vercel.com/docs/cli/curl)

From the repository root on a filesystem that supports symlinks, link to the project and validate with its Production settings. On Windows, use a WSL Linux filesystem or enable Developer Mode. Keep the pulled `.vercel/` files local and avoid printing their contents. These commands create a local build. [Vercel CLI pull](https://vercel.com/docs/cli/pull) · [Vercel CLI build](https://vercel.com/docs/cli/build)

```sh
npx vercel link --yes --project klu-st-flow
npx vercel pull --yes --environment=production
npx vercel build --prod
```

Keep the top-level response header keys and values in `vercel.ts` as non-empty string literals. `headers[1].headers[2]` is the workspace's `Content-Security-Policy` header. Inlining the policy lets schema validation read it directly. `npm --prefix frontend test` compiles the config for Production without runtime variables and Preview with placeholder runtime variables, then checks the header and routing properties and confirms that no proxy secret enters the generated config.

Use university-authorized sessions and real student-provided records for live verification. Keep secrets out of Git and keep passwords, cookies, CAPTCHA images and answers, and MFA codes out of logs. Students complete their own CAPTCHA in the browser.

The hosted relay receives the student password, CAPTCHA answer and any MFA code for submission to the university. It does not persist or log them. The browser receives `__Host-kl_erp_session` at the Vercel URL through the rewrite, with `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`, and no `Domain` attribute. It sends the cookie on subsequent same-origin `/api` requests. Logout clears it with the same attributes. The server keeps only its digest in the session table. The university's session cookies exist only in the temporary HTTP client and isolated Playwright context. On the enabled build, the Chromium launch check verifies that the native runtime has the required shared libraries. If it fails on Render, keep the opt-in off until the browser runtime is available. [Playwright browser dependencies](https://playwright.dev/python/docs/browsers#install-system-dependencies)

#### Check the ERP status codes

Run these no-cookie probes against the Vercel frontend. They leave the university ERP untouched.

```sh
base=https://klu-st-flow.vercel.app
curl -sS -o /dev/null -w '/api/health %{http_code}\n' "$base/api/health"
curl -sS -o /dev/null -w '/api/status %{http_code}\n' -H 'X-KL-ERP-Local: 1' "$base/api/status"
curl -sS -o /dev/null -w '/api/captcha %{http_code}\n' -H 'X-KL-ERP-Local: 1' "$base/api/captcha"
```

| Mode | `/api/health` | `/api/status` | `/api/captcha` |
| --- | --- | --- | --- |
| Default, provider off | `200` | `200` with `mode: unconfigured` | `404` |
| Provider configured, allowed Vercel origin, no session | `200` | `200` with `mode: relay` and `state: idle` | `401` because no challenge session exists |
| Provider configured, proxy secret or frontend origin rejected | `200` | `403` | `403` |

After the existing **Connect** flow creates a valid challenge, the image request uses that browser's session and its `X-KL-ERP-Challenge` header. A successful image response is `200 image/png`. The guarded endpoints return `403` for a missing local header or a rejected HTTPS origin. Avoid verbose curl modes or copying browser requests with cookies or challenge details.

### Verify the Render build locally

```powershell
$env:VITE_PUBLIC_SITE_URL = 'https://klu-st-flow.vercel.app'
npm.cmd --prefix frontend ci --include=dev
npm.cmd --prefix frontend run build:render
.\.venv\Scripts\python.exe -m pip install -r requirements-render.txt
.\.venv\Scripts\python.exe -m backend.deployment
```

Open `http://127.0.0.1:10000` to check the default flow. On Linux, use `npm` and `.venv/bin/python` and set the build variable with `export VITE_PUBLIC_SITE_URL=https://klu-st-flow.vercel.app`. Check `/health` and `/api/health` for JSON, and open **Student Workspace** to verify the official ERP link and browser-only import. Verify that `/tools` opens after a refresh and `/sitemap.xml` uses the production Vercel domain. On Render, resume the service first if it is suspended, deploy from the linked branch, and repeat these checks at the assigned HTTPS URL. [Search Console and sitemap setup](./SEO.md)

## Optional Google AdSense setup

Advertising is disabled by default. The `AdSlot` component is only used on public landing and educational-guide content, not on sign-in, calculator inputs, private student pages or error screens. The AdSense script is added only after the configured slot becomes visible and the visitor explicitly allows advertising. Public calculator values are never sent as ad parameters. Do not put student or private academic data on an advertising page.

Google publisher approval and a Google-certified consent management platform are not included or implied. The current preference panel is an additional first-party choice, not a certified CMP. Until the operator has Google approval, a genuine publisher ID and slot, a certified CMP integrated for applicable regions, and a real verification value, keep the settings disabled:

```text
VITE_ADSENSE_ENABLED=false
VITE_ADSENSE_CMP_READY=false
VITE_ADSENSE_CLIENT_ID=
VITE_ADSENSE_PUBLIC_SLOT_ID=
VITE_ADSENSE_VERIFICATION_CODE=
```

After those requirements are actually met, configure `VITE_ADSENSE_ENABLED=true`, `VITE_ADSENSE_CMP_READY=true`, the genuine `ca-pub-…` publisher ID, a Google-issued numeric public slot ID, and the Google-provided `ca-pub-…` ownership-verification value. Never use sample or invented identifiers. Rebuild and deploy; `ads.txt` will contain the corresponding publisher record, and the verification meta tag appears only on public pages. Recheck that the certified CMP obtains consent before any advertising request in each applicable jurisdiction. If this integration is not complete, leave ads disabled.

`frontend/.env.example` contains blank public deployment settings and is not a secrets file. Vite `VITE_` values are compiled into public assets, so never put credentials, session values or other secrets in them.


### Public record workspace

The public dashboard uses student-provided records. After loading an academic period in the authorized local dashboard, choose **Export records (JSON)**. Transfer your file to the device where you want to view the public workspace, open `/app`, and choose **Import academic records**. You can also enter records through the spreadsheet-style editor or the editable JSON example. Files are validated against a versioned schema with a 2 MB limit. Exports omit student names and credentials. Imported records stay in memory in the open tab, clear on refresh or **Clear records**, and never go to the public backend. Import a fresh file when your records change.
