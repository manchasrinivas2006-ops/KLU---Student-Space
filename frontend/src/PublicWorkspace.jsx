import { useEffect, useRef, useState } from 'react';
import { Dashboard } from './Dashboard.jsx';
import { SignInLayout } from './SignInLayout.jsx';
import API from './api-contract.json';
import { getPublicHealth } from './api.mjs';
import { downloadSnapshot, parseSnapshot, snapshotFromRows, SNAPSHOT_MAX_BYTES } from './record-snapshot.mjs';

const erpSignIn = import.meta.env.MODE === 'render' ? API.officialErp.path : 'https://newerp.kluniversity.in/';

const template = {
  format: 'klu-st-academic-records', version: 1, captured_at: null,
  data: { academic_year: '2026-2027', semester: 'Odd Sem', courses: [],
    attendance: [{ course_code: 'EXAMPLE', course_name: 'Replace with your course',
      component: 'L', attended: 17, conducted: 20 }] },
  timetable: null, profile: { department: '', campus: 'KLVZA', regulation: '' },
};
const manualDefaults = { year: '2026-2027', semester: 'Odd Sem', department: '', campus: '', regulation: '',
  attendance: '', timetable: '', marks: '' };
function ManualRecords({ onOpen }) {
  const [values, setValues] = useState(manualDefaults);
  const set = (key, value) => setValues(current => ({ ...current, [key]: value }));
  return <form className="records-form" onSubmit={event => { event.preventDefault(); onOpen(values); }}>
    <div className="public-field"><label htmlFor="manual-year">Academic year</label><input id="manual-year" required value={values.year} onChange={event => set('year', event.target.value)} /></div>
    <div className="public-field"><label htmlFor="manual-sem">Semester</label><select id="manual-sem" value={values.semester} onChange={event => set('semester', event.target.value)}>{['Odd Sem','Even Sem','Summer Sem','Term 3'].map(v => <option key={v}>{v}</option>)}</select></div>
    <div className="public-field"><label htmlFor="manual-campus">Campus (e.g. KLVZA)</label><input id="manual-campus" value={values.campus} onChange={event => set('campus', event.target.value)} /></div>
    <div className="public-field"><label htmlFor="manual-dept">Department (e.g. CSE-1)</label><input id="manual-dept" value={values.department} onChange={event => set('department', event.target.value)} /></div>
    <div className="public-field"><label htmlFor="manual-reg">Regulation (optional)</label><input id="manual-reg" value={values.regulation} onChange={event => set('regulation', event.target.value)} /></div>
    <p>Paste rows from a spreadsheet, with the columns below in order and no header. Leave any section you do not have empty. All examples are fictional.</p>
    <div className="public-field"><label htmlFor="manual-att">Attendance: course code, L/T/P/S, attended, conducted</label><textarea id="manual-att" placeholder={'DEMO\tL\t17\t20'} value={values.attendance} onChange={event => set('attendance', event.target.value)} /></div>
    <div className="public-field"><label htmlFor="manual-tt">Timetable: weekday, course code, L/T/P/S, start period, end period, room, section</label><textarea id="manual-tt" placeholder={'Monday\tDEMO\tL\t3\t4\tR101\tS-1'} value={values.timetable} onChange={event => set('timetable', event.target.value)} /></div>
    <div className="public-field"><label htmlFor="manual-marks">Internal marks: course code, assessment, obtained, maximum, weightage</label><textarea id="manual-marks" placeholder={'DEMO\tQuiz\t8\t10\t5'} value={values.marks} onChange={event => set('marks', event.target.value)} /></div>
    <button className="public-button primary" type="submit">Open my dashboard</button>
  </form>;
}
const state = (available) => ({ state: available ? 'ready' : 'idle', error: '' });

export function PublicWorkspace({ integrationMessage = '' }) {
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState('');
  const [raw, setRaw] = useState('');
  const [editing, setEditing] = useState(false);
  const [reading, setReading] = useState(false);
  const [serviceUnavailable, setServiceUnavailable] = useState(false);
  const fileInput = useRef(null);
  useEffect(() => {
    if (import.meta.env.MODE !== 'render') return;
    const controller = new AbortController();
    getPublicHealth({ signal: controller.signal }).catch(() => {
      if (!controller.signal.aborted) setServiceUnavailable(true);
    });
    return () => controller.abort();
  }, []);
  function load(text) {
    try { setSnapshot(parseSnapshot(text)); setError(''); setRaw(''); setEditing(false); }
    catch (problem) { setError(problem.message); }
  }
  async function importFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > SNAPSHOT_MAX_BYTES) { setError('Choose an academic JSON file smaller than 2 MB.'); return; }
    setReading(true);
    try { load(await file.text()); }
    catch { setError('This file could not be read.'); }
    finally { setReading(false); }
  }
  function chooseFile() { if (!reading) fileInput.current?.click(); }
  function closeRecords() { if (reading) return; setSnapshot(null); setRaw(''); setError(''); }
  const input = <input ref={fileInput} type="file" accept=".json,application/json" hidden
    aria-label="Select academic records JSON" onChange={importFile} disabled={reading} />;
  if (snapshot) {
    const { data, timetable, profile, captured_at } = snapshot;
    const filters = { academic_year: data.academic_year, semester: data.semester,
      academic_years: [{ value: data.academic_year, label: data.academic_year }],
      semesters: [{ value: data.semester, label: data.semester }] };
    return <>{input}<Dashboard data={data} timetable={timetable} profile={profile} filters={filters}
      imported refreshedAt={captured_at ? new Date(captured_at) : null} busy={reading ? 'Reading records…' : ''} error={error}
      moduleStatus={{ internals: state(data.courses.length > 0), plans: state(data.courses.some(c => c.plan)),
        attendance: state(data.attendance !== null), timetable: state(timetable !== null) }}
      profileStatus={state(profile !== null)} onFetch={event => { event.preventDefault(); chooseFile(); }}
      onYear={() => {}} onSemester={() => {}} onReloadFilters={chooseFile}
      onRetryModule={chooseFile} onRetryProfile={chooseFile} onLogout={closeRecords} /></>;
  }
  return <SignInLayout>
    <section className="sign-in" aria-labelledby="student-sign-in">
      <h2 id="student-sign-in">Student sign-in</h2>
      <p className="session">Enter your university credentials on the official ERP website.</p>
      {integrationMessage && <p role="status" className="session">{integrationMessage}</p>}
      <a className="login-submit" href={erpSignIn} target="_blank" rel="noopener noreferrer">Sign in to official ERP</a>
      <p className="session">To open the KLU ST dashboard, import a records file from the local app or enter your records. Imported data stays in this tab and clears on refresh.</p>
      <div className="records-actions">
        <button className="secondary" type="button" onClick={chooseFile} disabled={reading}>{reading ? 'Opening…' : 'Import academic records'}</button>
        <button className="secondary" type="button" aria-expanded={editing} onClick={() => { setEditing(v => !v); setError(''); }}>{editing ? 'Close editor' : 'Enter records manually'}</button>
      </div>
      {input}
      {serviceUnavailable && <p role="status" className="session">The public service check failed. You can still open or enter records in this tab.</p>}
    </section>
    {editing && <section className="sign-in records-editor">
      <h2>Enter your academic records</h2>
      <ManualRecords onOpen={values => {
        try { setSnapshot(snapshotFromRows(values)); setEditing(false); setError(''); }
        catch (problem) { setError(problem.message); }
      }} />
      <details>
        <summary>Advanced JSON editor</summary><p>Paste your record JSON or edit the example template. Replace example values with your own records before opening. For detailed internals and timetables, use the export from the local application.</p>
        <div className="records-actions">
          <button className="secondary" type="button" onClick={() => setRaw(JSON.stringify(template, null, 2))}>Load example template</button>
          <button className="secondary" type="button" onClick={() => downloadSnapshot(template, 'klu-st-example.json')}>Download example</button>
        </div>
        <label htmlFor="academic-json">Academic records JSON</label>
        <textarea id="academic-json" rows={12} value={raw} onChange={event => setRaw(event.target.value)} />
        <button type="button" onClick={() => load(raw)} disabled={!raw.trim()}>Open dashboard</button>
      </details>
    </section>}
    {error && <p role="alert" className="error">{error}</p>}
    <nav className="records-actions workspace-links session" aria-label="Public resources">
      <a href="/tools">Explore free tools</a><a href="/guides">Read student guides</a>
    </nav>
  </SignInLayout>;
}
