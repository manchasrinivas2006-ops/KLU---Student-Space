# KLU ST — Student Space

The app opens on a dedicated same-page ERP sign-in form. The default installation displays the form with its controls disabled and names the missing university-approved provider settings. The CAPTCHA area shows an availability message until that provider supplies a genuine challenge. Starting the default server creates no ERP session.

When configured, each browser profile gets its own ERP adapter and session. FastAPI uses a random HttpOnly, SameSite cookie to associate API calls with that session. Session activity extends the 30-minute idle limit, and each session has a four-hour maximum lifetime. Background status polling leaves both limits in effect. Logout, expiry, and server shutdown close the adapter. On a shared browser profile, log out before another student signs in. The app keeps returned marks in React state.

## Start on Windows

Install Python 3.11 or later and Node.js 22.12 or later in a supported Vite Node.js release line. Run the initial setup from the project root in PowerShell. [Vite requirements](https://vite.dev/guide/#scaffolding-your-first-vite-project)

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m playwright install chromium
npm.cmd --prefix frontend ci
```

Start both services from that same terminal with one command.

```powershell
.\.venv\Scripts\python.exe dev.py
```

Open `http://127.0.0.1:5173/`. The public landing page and tools are available without ERP sign-in. Open `http://127.0.0.1:5173/app` for the private ERP sign-in and dashboard. The launcher starts FastAPI from the active `.venv`, verifies the API contract version and checks that the authenticated internals, attendance, and timetable routes are registered before starting Vite. Startup failures are reported without printing backend logs. Press Ctrl+C in the launcher terminal to stop both services. Vite forwards `/api` from `127.0.0.1:5173` to FastAPI at `127.0.0.1:8000`.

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

The browser adapter keeps session-scoped, in-memory caches for the selected academic period and rechecks ERP sign-in before serving a cached report. Refresh refetches the requested report. Switching periods, logout, expiry, and server shutdown clear the academic caches. `KLU_PERF` launcher entries report stage names and elapsed milliseconds.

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
.\.venv\Scripts\python.exe dev.py
```

`GET /api/status` names missing or invalid configuration. The API requires `X-KL-ERP-Local: 1`. The loopback backend loads the ERP login HTML, checks its action against `KL_ERP_APPROVED_SUBMIT_URL`, and uses the same in-memory ERP cookie jar for the CAPTCHA, refresh, MFA requirement check, and credential submission. The app relays the PNG to the browser without caching and limits each challenge to five minutes locally. ERP may expire it sooner.

- `POST /api/connect` opens a challenge and sets the opaque local session cookie. `GET /api/captcha` serves the current image with that cookie and the `X-KL-ERP-Challenge` header. `POST /api/login/refresh` replaces the challenge.
- `POST /api/login` accepts the user-entered credentials for that challenge. The backend keeps secrets in memory during the request. The ERP evaluates the CAPTCHA and MFA code. The adapter passes the authenticated session to the existing browser reader, which verifies the signed-in page before the app serves filters or marks.
- `POST /api/logout` clears the local session and asks the reader to sign out of ERP when authenticated. Server shutdown and session expiry release the associated resources.

Other university-approved adapters can still use the direct browser submission contract in `create_app`. That flow requires credentialed CORS for the configured submission and image URLs.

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
npm.cmd --prefix frontend run build
```

## Public website and deployment

The public routes are `/`, `/kl-timetable`, `/kl-internals-calculator`, `/kl-attendance-calculator`, `/kl-ltps-calculator`, `/kl-period-timings`, `/about`, `/contact`, `/privacy-policy`, `/terms-and-conditions`, `/disclaimer`, `/faq`, `/guides`, and `/tools`. The production build prerenders public pages with canonical and social metadata, JSON-LD, and breadcrumbs. It also generates `sitemap.xml`, `robots.txt`, and a custom `404.html`. The build writes `ads.txt` when AdSense is enabled with a valid publisher and slot. The public `/app` page opens a browser-only workspace for student-provided academic JSON records. It carries `noindex, nofollow`, never sends records to the backend, and does not request ERP credentials. On localhost, `/app` opens the private sign-in flow through the Vite proxy.

### Render

Use the repository root, with `pip install -r requirements.txt` as the build command and the following start command.

```sh
uvicorn backend.__main__:create_app_from_environment --factory --host 0.0.0.0 --port "$PORT" --no-proxy-headers --no-access-log
```

Set the health check path to `/health`. Render supplies `PORT`, `RENDER=true` and `RENDER_EXTERNAL_HOSTNAME` automatically. Set these service variables.

```dotenv
KL_ST_PUBLIC_ORIGIN=https://klu-student-space.manchasrinivas2006.workers.dev
KL_ST_TRUSTED_HOSTS=klu-student-space.onrender.com
```

`KL_ST_PUBLIC_ORIGIN` is required and must be the exact HTTPS frontend origin. `KL_ST_TRUSTED_HOSTS` is optional on Render because the code falls back to `RENDER_EXTERNAL_HOSTNAME`. It accepts a comma-separated list of exact hostnames, with `localhost` and `127.0.0.1` retained. The public factory serves only `GET /health` and limits CORS to the configured origin on that route. Keep `KL_ERP_APPROVED_*` settings and ERP credentials on your local machine. The Render app starts without ERP routes, a provider, browser credentials or student sessions.

### Cloudflare Workers

In Workers Builds set the root directory to `frontend`, build command to `npm run build`, and deploy command to `npx wrangler deploy`. `frontend/.env.production` supplies the following public Vite build variables. If you configure them in the dashboard, use Workers Builds variables so they are present during `npm run build`.

```dotenv
VITE_API_BASE_URL=https://klu-student-space.onrender.com
VITE_PUBLIC_SITE_URL=https://klu-student-space.manchasrinivas2006.workers.dev
```

The frontend fetches `${VITE_API_BASE_URL}/health` directly. The Worker serves prerendered pages from `dist` and returns JSON 404 responses for `/api` and `/api/*`. `VITE_PUBLIC_SITE_URL` is the origin used for canonical links, sitemap entries, social metadata and structured data. Set `VITE_GOOGLE_SITE_VERIFICATION` at build time only when you have a genuine token. See [SEO.md](./SEO.md) for Search Console setup.

After deploying, verify that the Render `/health` returns `{"status":"ok"}`, that it sends the Cloudflare origin in `Access-Control-Allow-Origin` when requested from that origin, and that the public `/app` supports opening and clearing an academic JSON snapshot. ERP paths should return 404 on both deployments. Check `/sitemap.xml` and the canonical links on the Cloudflare site.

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

The public dashboard uses imported records, not live ERP authentication. From the local dashboard after loading the academic period, choose **Export records (JSON)**. Transfer your own file to the device where you want to view the public workspace, open `/app`, and choose **Import academic records**. Alternatively, the public workspace offers spreadsheet-style manual entry and an editable JSON example for entering your own academic data. The file format is versioned, limited to 2 MB and validated against an allowlist; student name and credentials are not exported. Imported records are held in memory only, are cleared on refresh or Clear records, and are never transmitted to the public backend. To update, import a new file. The example is fictional. Live ERP authentication on a public deployment still requires a university-authorized integration. No Render environment changes are needed for this dashboard.
