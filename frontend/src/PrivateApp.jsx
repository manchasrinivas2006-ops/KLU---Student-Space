import { useCallback, useEffect, useRef, useState } from 'react';
import { ApprovedSignIn } from './ApprovedSignIn.jsx';
import { Dashboard } from './Dashboard.jsx';
import API from './api-contract.json';
import { api } from './api.mjs';
import { makeSnapshot, downloadSnapshot } from './record-snapshot.mjs';
import { latestAcademicYear, preferredSemester } from './period.mjs';

const initialSession = { state: 'idle', message: 'Checking ERP sign-in availability…', mode: 'unconfigured' };
const emptyFilters = { academic_years: [], semesters: [], academic_year: '', semester: '' };
const moduleEndpoints = {
  internals: API.dashboardInternals, attendance: API.attendance, timetable: API.timetable, plans: API.evaluationPlans,
};
const emptyModules = () => Object.fromEntries(Object.keys(moduleEndpoints).map((name) => [name, { state: 'idle', error: '' }]));

export function PrivateApp() {
  const [session, setSession] = useState(initialSession);
  const [filters, setFilters] = useState(emptyFilters);
  const [data, setData] = useState(null);
  const [profile, setProfile] = useState(null);
  const [profileStatus, setProfileStatus] = useState({ state: 'idle', error: '' });
  const [timetable, setTimetable] = useState(null);
  const [moduleStatus, setModuleStatus] = useState(emptyModules);
  const [refreshedAt, setRefreshedAt] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [statusError, setStatusError] = useState('');
  const [notice, setNotice] = useState('');
  const [reachable, setReachable] = useState(true);
  const [pending, setPending] = useState(false);
  const attempt = useRef(null);
  const moduleRequest = useRef(null);
  const profileRequest = useRef(null);
  const startedSignIn = useRef(false);
  const configured = session.mode !== 'unconfigured';
  const connected = !statusError && session.api_version === API.version && session.state === 'authenticated';
  const canLogout = session.state === 'authenticated' || session.state === 'awaiting_login';

  const loadProfile = useCallback(async () => {
    profileRequest.current?.abort();
    const controller = new AbortController();
    profileRequest.current = controller;
    setProfileStatus({ state: 'loading', error: '' });
    try {
      const value = await api(API.profile, { signal: controller.signal, timeout: 180000 });
      if (controller.signal.aborted) return;
      setProfile(value);
      setProfileStatus({ state: 'ready', error: '' });
    } catch (problem) {
      if (controller.signal.aborted) return;
      setProfileStatus({ state: 'error', error: problem.message });
      if (problem.status === 401) {
        setSession((current) => ({ ...current, state: 'expired', message: problem.message }));
      }
    }
  }, []);

  useEffect(() => {
    if (connected) void loadProfile();
    else {
      setProfile(null);
      setProfileStatus({ state: 'idle', error: '' });
    }
    return () => profileRequest.current?.abort();
  }, [connected, loadProfile]);

  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    let timer;
    async function poll() {
      try {
        const latest = await api(API.status, { signal: controller.signal, timeout: 200000 });
        if (controller.signal.aborted) return;
        setSession(latest);
        setReachable(true);
        setStatusError(latest.api_version === API.version
          ? '' : 'The running backend is outdated. Stop the old process and restart KLU ST with start.bat.');
      } catch (problem) {
        if (!controller.signal.aborted) {
          setReachable(Boolean(problem.status));
          setStatusError(problem.message);
          if (!problem.status) setSession(initialSession);
        }
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, 10000);
      }
    }
    poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [busy]);

  const run = useCallback(async (label, action) => {
    setBusy(label);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (problem) {
      setError(problem.message);
      if (problem.status === 401) {
        moduleRequest.current?.controllers.forEach((controller) => controller.abort());
        moduleRequest.current = null;
        setStatusError(problem.message);
        setSession((current) => ({ ...current, state: 'expired', message: problem.message }));
        setFilters(emptyFilters);
        setData(null);
        setTimetable(null);
        setModuleStatus(emptyModules());
        setRefreshedAt(null);
      }
    } finally {
      setBusy('');
    }
  }, []);

  const loadModule = useCallback(async (name, selection, signal) => {
    setModuleStatus((current) => ({ ...current, [name]: { state: 'loading', error: '' } }));
    try {
      const result = await api(moduleEndpoints[name], { body: selection, signal, timeout: 180000 });
      if (signal.aborted) return;
      if (name === 'internals' || name === 'plans') {
        setData((current) => ({ ...current, ...result, attendance: current?.attendance ?? null }));
      } else if (name === 'attendance') {
        setData((current) => current && ({ ...current, attendance: result }));
      } else {
        setTimetable(result);
      }
      setRefreshedAt(new Date());
      setModuleStatus((current) => ({ ...current, [name]: { state: 'ready', error: '' } }));
      return true;
    } catch (problem) {
      if (signal.aborted || problem.name === 'AbortError') return;
      setModuleStatus((current) => ({ ...current, [name]: { state: 'error', error: problem.message } }));
      if (problem.status === 401) {
        moduleRequest.current?.controllers.forEach((controller) => controller.abort());
        moduleRequest.current = null;
        setStatusError(problem.message);
        setSession((current) => ({ ...current, state: 'expired', message: problem.message }));
        setFilters(emptyFilters);
        setData(null);
        setTimetable(null);
        setModuleStatus(emptyModules());
        setRefreshedAt(null);
      }
      return false;
    }
  }, []);

  const startModule = useCallback((active, name, refresh) => {
    active.controllers.get(name)?.abort();
    if (name === 'internals') active.controllers.get('plans')?.abort();
    const controller = new AbortController();
    active.controllers.set(name, controller);
    const selection = { ...active.selection, refresh };
    if (name === 'internals') setModuleStatus((current) => ({ ...current, plans: { state: 'idle', error: '' } }));
    const request = loadModule(name, selection, controller.signal);
    void request.then((loaded) => {
      if (moduleRequest.current !== active || active.controllers.get(name) !== controller) return;
      active.controllers.delete(name);
      if (loaded && name === 'internals') {
        const plans = new AbortController();
        active.controllers.set('plans', plans);
        void loadModule('plans', selection, plans.signal).finally(() => {
          if (active.controllers.get('plans') === plans) active.controllers.delete('plans');
        });
      }
    });
  }, [loadModule]);

  const loadAcademicModules = useCallback((selection, refresh = false) => {
    if (!selection.academic_year || !selection.semester) return;
    const key = `${selection.academic_year}\u0000${selection.semester}`;
    const samePeriod = moduleRequest.current?.key === key;
    if (samePeriod && !refresh) return;
    moduleRequest.current?.controllers.forEach((controller) => controller.abort());
    const active = { key, selection, controllers: new Map() };
    moduleRequest.current = active;
    if (!samePeriod) {
      setData({ academic_year: selection.academic_year, semester: selection.semester, courses: [], attendance: null, warnings: [] });
      setTimetable(null);
      setRefreshedAt(null);
    }
    setModuleStatus(emptyModules());
    for (const name of ['internals', 'attendance', 'timetable']) startModule(active, name, refresh);
  }, [startModule]);

  const retryModule = useCallback((name) => {
    const selection = moduleRequest.current?.selection
      ?? (filters.academic_year && filters.semester
        ? { academic_year: filters.academic_year, semester: filters.semester } : null);
    if (!selection || !moduleEndpoints[name]) return;
    let active = moduleRequest.current;
    if (!active || active.key !== `${selection.academic_year}\u0000${selection.semester}`) {
      active?.controllers.forEach((controller) => controller.abort());
      active = { key: `${selection.academic_year}\u0000${selection.semester}`, selection, controllers: new Map() };
      moduleRequest.current = active;
    }
    startModule(active, name, true);
  }, [filters.academic_year, filters.semester, startModule]);

  const loadFilters = useCallback(() => run('Reading ERP filters…', async () => {
    const next = await api(API.filters);
    const latestYear = latestAcademicYear(next.academic_years);
    const selectedYear = latestYear?.value ?? next.academic_year;
    const yearFilters = latestYear && latestYear.value !== next.academic_year
      ? await api(API.selectYear, { body: { academic_year: latestYear.value } }) : next;
    const selectedSemester = preferredSemester(yearFilters.semesters, yearFilters.semester);
    const selectedFilters = { ...yearFilters, academic_year: selectedYear, semester: selectedSemester };
    setFilters(selectedFilters);
    if (selectedFilters.academic_year && selectedFilters.semester
      && selectedFilters.academic_years.some(({ value }) => value === selectedFilters.academic_year)
      && selectedFilters.semesters.some(({ value }) => value === selectedFilters.semester)) {
      loadAcademicModules({ academic_year: selectedFilters.academic_year, semester: selectedFilters.semester });
    }
  }), [loadAcademicModules, run]);

  useEffect(() => {
    if (!connected) {
      moduleRequest.current?.controllers.forEach((controller) => controller.abort());
      moduleRequest.current = null;
      setFilters(emptyFilters);
      setData(null);
      setTimetable(null);
      setModuleStatus(emptyModules());
      setRefreshedAt(null);
      return;
    }
    const selection = attempt.current?.selection;
    attempt.current = null;
    setPending(false);
    if (!selection) {
      loadFilters();
      return;
    }
    run('Checking academic period…', async () => {
      const next = await api(API.selectYear, { body: { academic_year: selection.academic_year } });
      const offered = next.academic_year === selection.academic_year &&
        next.semesters.some(({ value }) => value === selection.semester);
      setFilters(offered ? { ...next, semester: selection.semester } : next);
      if (!offered) throw new Error('Choose an academic year and semester available for your ERP account.');
      loadAcademicModules(selection);
    });
  }, [connected, loadAcademicModules, loadFilters, run]);

  useEffect(() => {
    if (!pending) return;
    const current = attempt.current;
    const feedback = session.feedback;
    if (session.state === 'closed' || session.state === 'expired' || !reachable
      || (current && feedback?.challenge_id === current.id && feedback.code !== 'mfa_required')) {
      attempt.current = null;
      setPending(false);
    }
  }, [pending, reachable, session]);

  useEffect(() => {
    if (!pending || session.feedback?.code === 'mfa_required') return;
    const current = attempt.current;
    const timer = setTimeout(() => {
      if (attempt.current !== current) return;
      attempt.current = null;
      setPending(false);
      setError('ERP sign-in took too long. Refresh the CAPTCHA and try again.');
    }, 45000);
    return () => clearTimeout(timer);
  }, [pending, session.feedback?.code]);

  const startSignIn = useCallback(() => {
    run('Requesting an ERP CAPTCHA…', async () => {
      setSession(await api(API.connect));
      setReachable(true);
      setStatusError('');
    });
  }, [run]);

  useEffect(() => {
    if (!reachable || statusError || !configured || startedSignIn.current) return;
    startedSignIn.current = true;
    if (['idle', 'expired', 'closed'].includes(session.state)) {
      startSignIn();
    }
  }, [startSignIn, reachable, configured, session.state, statusError]);

  function refreshChallenge() {
    if (!reachable || !configured) return;
    attempt.current = null;
    setPending(false);
    if (session.state !== 'awaiting_login') {
      startSignIn();
      return;
    }
    run('Loading a new CAPTCHA…', async () => {
      try {
        setSession(await api(API.loginRefresh));
      } catch (problem) {
        if (problem.status !== 401) throw problem;
        setSession(await api(API.connect));
      }
      setStatusError('');
    });
  }

  async function submitApproved(url, body, id, selection) {
    if (session.mode === 'relay') {
      await run('Signing in to ERP…', async () => {
        const result = api(API.login, { body: Object.fromEntries(body), timeout: 75000 });
        body.delete('password');
        body.delete('verification_code');
        body.delete('mfa_code');
        setSession(await result);
        setStatusError('');
      });
      return;
    }
    if (session.mode !== 'direct' || attempt.current) return;
    const current = { id, selection };
    attempt.current = current;
    setPending(true);
    setError('');
    try {
      // This request goes directly to the approved provider. Our API never sees these fields.
      const request = new Request(url, {
        method: 'POST', body, credentials: 'include', mode: 'cors', redirect: 'error',
        referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(20000),
      });
      body.delete('password');
      body.delete('verification_code');
      const response = await fetch(request);
      response.body?.cancel().catch(() => {});
      if (!response.ok && ![400, 401, 403, 409, 422].includes(response.status)) throw new Error();
    } catch {
      if (attempt.current === current) {
        attempt.current = null;
        setPending(false);
        setError('Could not reach the university sign-in service. Refresh the CAPTCHA and try again.');
      }
    } finally {
      body.delete('password');
      body.delete('verification_code');
    }
  }

  function selectYear(event) {
    const academic_year = event.target.value;
    moduleRequest.current?.controllers.forEach((controller) => controller.abort());
    moduleRequest.current = null;
    setData(null);
    setTimetable(null);
    setModuleStatus(emptyModules());
    setRefreshedAt(null);
    run('Reading semesters…', async () => {
      setFilters(await api(API.selectYear, { body: { academic_year } }));
    });
  }

  function selectSemester(event) {
    moduleRequest.current?.controllers.forEach((controller) => controller.abort());
    moduleRequest.current = null;
    setData(null);
    setTimetable(null);
    setModuleStatus(emptyModules());
    setRefreshedAt(null);
    setError('');
    setFilters({ ...filters, semester: event.target.value });
  }

  function fetchDashboard(event) {
    event.preventDefault();
    loadAcademicModules({ academic_year: filters.academic_year, semester: filters.semester }, !!data);
  }

  function logout() {
    attempt.current = null;
    profileRequest.current?.abort();
    setProfile(null);
    setProfileStatus({ state: 'idle', error: '' });
    moduleRequest.current?.controllers.forEach((controller) => controller.abort());
    moduleRequest.current = null;
    setPending(false);
    setData(null);
    setTimetable(null);
    setModuleStatus(emptyModules());
    setRefreshedAt(null);
    run('Closing ERP session…', async () => {
      const outcome = await api(API.logout);
      setSession({ ...initialSession, mode: session.mode });
      setNotice(outcome.message);
    });
  }

  function exportRecords() {
    try {
      downloadSnapshot(makeSnapshot({ data, timetable, profile, refreshedAt }));
      setError('');
    } catch (problem) { setError(problem.message); }
  }

  if (connected) return <Dashboard {...{ data, filters, busy, error, refreshedAt, timetable, moduleStatus, profile, profileStatus }}
    onFetch={fetchDashboard} onYear={selectYear} onSemester={selectSemester} onReloadFilters={loadFilters}
    onExport={data && refreshedAt && !Object.values(moduleStatus).some(item => item.state === 'loading') ? exportRecords : undefined}
    onLogout={logout} onRetryModule={retryModule} onRetryProfile={loadProfile} />;

  return (
    <main>
      <header>
        <div className="heading">
          <h1>KLU ST</h1>
          <button type="button" className="secondary" onClick={logout} disabled={!!busy || !canLogout}>
            Logout
          </button>
        </div>
        <p className="session" role="status">{statusError || notice || session.message}</p>
      </header>

      {!connected && (
        <ApprovedSignIn session={session} reachable={reachable} busy={!!busy} pending={pending}
          statusUnavailable={!!statusError || session.api_version !== API.version}
          onRefresh={refreshChallenge} onSubmit={submitApproved} />
      )}

      {!!busy && <p role="status" className="loading"><span aria-hidden="true" />{busy}</p>}
      {!!error && <p role="alert" className="error">{error}</p>}

    </main>
  );
}

