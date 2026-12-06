import { useState } from 'react';
import { ATTENDANCE_POLICIES, LTPS } from './attendance-policy.mjs';
import {
  attendance, attendanceTone, decimal, formatNumber as score, progress, simulateAttendance,
  simulateWeightedAttendance, weightedClassTargets,
} from './calculations.mjs';
import { upcomingAttendanceClasses } from './timetable.mjs';

const hasPercentage = (value) => value !== null && value !== undefined;
const percent = (value) => hasPercentage(value) ? `${score(value)}%` : '—';
const weightLabel = (weight) => weight == null ? '—' : `${Number(weight) * 100}%`;
const recordKey = (record) => JSON.stringify([record.component, record.section, record.from_date, record.erp_year,
  record.erp_semester, record.attended, record.conducted, record.absent, record.tcbr, record.reported_percentage]);

export function policyLabel(policy, profile) {
  const appliedPolicy = policy ?? ATTENDANCE_POLICIES[1];
  const missingDepartment = !String(profile?.department ?? '').trim()
    || /^(UNKNOWN(?: DEPARTMENT)?|DEPARTMENT UNAVAILABLE|UNAVAILABLE(?: FROM ERP)?|NOT AVAILABLE|NOT DETECTED)$/i
      .test(String(profile.department).trim());
  const label = appliedPolicy.id === 'klvza-cse-1' ? 'CSE-1 LTPS' : 'Standard LTPS';
  const fallback = appliedPolicy.id !== 'klvza-cse-1' && missingDepartment ? ' (Default)' : '';
  const weights = Object.keys(LTPS)
    .map((type) => `${LTPS[type]} ${weightLabel(appliedPolicy.weights[type])}`).join(' · ');
  return `${label}${fallback} · Application-configured · ${weights}`;
}

function AttendanceStats({ stats, target, conducted }) {
  if (!stats) return <p className="muted">Provide a valid target and counts with attended classes at most the number conducted.</p>;
  return <>
    <div className="course-metrics attendance-metrics">
      <div><span>Count-based attendance</span><strong>{percent(stats.percentage)}</strong></div>
      <div><span>May miss</span><strong>{String(stats.misses)}</strong></div>
      <div><span>Consecutive classes to reach {target}%</span><strong>{stats.needed === null ? 'Impossible' : String(stats.needed)}</strong></div>
    </div>
    {hasPercentage(stats.percentage) && <progress className={stats.onTarget ? 'on-track' : 'below-track'} value={progress(stats.percentage)} max="100" aria-label="Count-based attendance" />}
    {String(conducted) === '0' && <p className="muted">No classes have been conducted. A percentage appears after the first class.</p>}
    {stats.needed === null && <p className="warning-text">A 100% target cannot be regained after a missed class.</p>}
    {stats.needed !== null && !stats.attainable && <p className="warning-text">The target is unattainable within the remaining schedule.</p>}
  </>;
}

function PlanClasses({ record, target }) {
  const [take, setTake] = useState('');
  const [skip, setSkip] = useState('');
  const [remaining, setRemaining] = useState('');
  const hasInput = take !== '' || skip !== '' || remaining !== '';
  const scheduled = record.remaining ?? remaining;
  const result = hasInput ? simulateAttendance(record.attended, record.conducted, target, scheduled, take, skip) : null;
  return <details className="academic-disclosure">
    <summary>Plan classes</summary>
    <div className="prediction-grid">
      <label>Future classes attended<input type="number" min="0" step="1" value={take} onChange={(e) => setTake(e.target.value)} /></label>
      <label>Future classes missed<input type="number" min="0" step="1" value={skip} onChange={(e) => setSkip(e.target.value)} /></label>
      {record.remaining == null ? <label>Classes left on the schedule (optional)
        <input type="number" min="0" step="1" value={remaining} onChange={(e) => setRemaining(e.target.value)} /></label>
        : <p className="muted">{record.remaining} scheduled classes left.</p>}
    </div>
    {result?.beyondSchedule ? <p className="warning-text">The plan exceeds the remaining schedule.</p> : result ? <>
      <p>Predicted attendance <strong>{percent(result.percentage)}</strong> · {hasPercentage(result.percentage) ? (result.onTarget ? 'On target' : 'Below target') : 'No classes in this plan'}</p>
      <p>{result.needed === null ? 'The target cannot be recovered.' : `${result.needed} more consecutive attended classes needed.`}
        {result.needed !== null && !result.attainable && ' The remaining schedule is too short.'}</p>
    </> : hasInput && <p className="warning-text">Enter whole class counts and a valid target.</p>}
    <button className="secondary" onClick={() => { setTake(''); setSkip(''); setRemaining(''); }}>Reset plan</button>
  </details>;
}

function ComponentAttendance({ record, target }) {
  const stats = record.stats;
  return <div className="attendance-component">
    <div className="component-heading"><h3>{record.component}</h3>{record.section && <span className="badge">Section {record.section}</span>}</div>
    <p className="muted">{record.attended ?? '—'} attended / {record.conducted ?? '—'} conducted · {record.absent ?? '—'} absent
      {record.tcbr != null && ` · Tcbr ${record.tcbr}`}
      {record.reported_percentage != null && ` · ERP ${record.reported_percentage}%`}</p>
    {stats ? <><AttendanceStats stats={stats} target={target} conducted={record.conducted} /><PlanClasses record={record} target={target} /></>
      : <p className="muted">Count-based calculations require verified attended and conducted counts and a valid target.</p>}
  </div>;
}

function PersonalAttendance({ target }) {
  const [attended, setAttended] = useState('');
  const [conducted, setConducted] = useState('');
  const [remaining, setRemaining] = useState('');
  const stats = attendance(attended, conducted, target, remaining);
  return <details className="academic-disclosure personal-attendance"><summary>Calculate from my own counts</summary>
    <p className="muted">Use counts from your attendance record to plan a course or class component. These entries are kept in this view.</p>
    <div className="prediction-grid">
      <label>Attended<input type="number" min="0" step="1" value={attended} onChange={(e) => setAttended(e.target.value)} /></label>
      <label>Conducted<input type="number" min="0" step="1" value={conducted} onChange={(e) => setConducted(e.target.value)} /></label>
      <label>Classes remaining (optional)<input type="number" min="0" step="1" value={remaining} onChange={(e) => setRemaining(e.target.value)} /></label>
    </div>
    {attended !== '' && conducted !== '' && <AttendanceStats {...{ stats, target, conducted }} />}
    {stats && <PlanClasses record={{ attended, conducted, remaining: remaining || null }} target={target} />}
  </details>;
}

function WeightedPlan({ course, policy, target, timetable, period }) {
  const [future, setFuture] = useState({});
  const [planned, setPlanned] = useState({});
  const [selected, setSelected] = useState('');
  const [units, setUnits] = useState('');
  const upcoming = upcomingAttendanceClasses(timetable, period, course.code);
  const slot = upcoming.find(({ id }) => id === selected);
  const scheduledUnits = policy.timetableUnit === 'period' ? slot?.period_count
    : policy.timetableUnit === 'session' ? 1 : Number(units);
  const validUnits = Number.isSafeInteger(scheduledUnits) && scheduledUnits > 0 && scheduledUnits <= 999999999;
  const types = Object.keys(LTPS);
  const extras = Object.values(planned);
  const combined = Object.fromEntries(types.map((type) => [type, Object.fromEntries(['attend', 'miss'].map((action) => {
    const entered = future[type]?.[action] || '0';
    const count = extras.filter((entry) => entry.component === type && entry.action === action)
      .reduce((sum, entry) => sum + entry.units, 0);
    return [action, /^\d{1,9}$/.test(entered) ? String(Number(entered) + count) : entered];
  }))]));
  const projection = simulateWeightedAttendance(course.stats, policy, target, combined);
  const change = (type, action, value) => setFuture((current) => ({
    ...current, [type]: { ...current[type], [action]: value },
  }));
  const choose = (action) => {
    if (!slot || !validUnits) return;
    setPlanned((current) => ({ ...current, [slot.id]: { ...slot, action, units: scheduledUnits } }));
    setSelected('');
    setUnits('');
  };
  function slotLabel({ date, component, start_period: start, end_period: end, section, room }) {
    return [date, component, start === end ? `Period ${start}` : `Periods ${start}–${end}`, section, room].filter(Boolean).join(' · ');
  }
  return <details className="academic-disclosure">
    <summary>Plan Attendance</summary>
    <div className="attendance-plan-grid">
      <span>Component</span><span>Attend</span><span>Miss</span>
      {types.map((type) => <div className="attendance-plan-row" key={type}>
        <strong>{type}</strong>
        {['attend', 'miss'].map((action) => <input key={action} type="number" min="0" step="1" placeholder="0"
          aria-label={`${type} classes to ${action}`} value={future[type]?.[action] ?? ''}
          onChange={(event) => change(type, action, event.target.value)} />)}
      </div>)}
    </div>
    {!!upcoming.length && <div className="prediction-grid">
      <label>Upcoming timetable class
        <select value={selected} onChange={(event) => { setSelected(event.target.value); setUnits(''); }}>
          <option value="">Choose a class</option>
          {upcoming.map((item) => <option key={item.id} value={item.id} disabled={!!planned[item.id]}>{slotLabel(item)}</option>)}
        </select>
      </label>
      {!policy.timetableUnit && <label>Attendance units for selected class
        <input type="number" min="1" step="1" value={units} onChange={(event) => setUnits(event.target.value)} />
      </label>}
      <div className="attendance-plan-actions">
        <button type="button" className="secondary" disabled={!slot || !validUnits} onClick={() => choose('attend')}>Add as attended</button>
        <button type="button" className="secondary" disabled={!slot || !validUnits} onClick={() => choose('miss')}>Add as missed</button>
      </div>
    </div>}
    {!!extras.length && <ul className="attendance-planned">{extras.map((item) => <li key={item.id}>
      <span>{slotLabel(item)} · {item.units} {item.action === 'attend' ? 'attended' : 'missed'}</span>
      <button type="button" className="secondary" onClick={() => setPlanned((current) => {
        const next = { ...current };
        delete next[item.id];
        return next;
      })}>Remove</button>
    </li>)}</ul>}
    {projection ? <p aria-live="polite" className={attendanceTone(projection)}>
      Projected weighted attendance <strong>{percent(projection.percentage)}</strong>
      {projection.onTarget !== null && ` · ${projection.onTarget ? 'At or above' : 'Below'} ${target}% target`}
    </p> : <p role="status">Enter whole, non-negative class counts.</p>}
  </details>;
}

function WeightedBreakdown({ course, policy, profile }) {
  return <details className="academic-disclosure">
    <summary>How It’s Calculated</summary>
    <p>{policyLabel(policy, profile)}</p>
    <div className="attendance-math">
      {course.parts.map((part) => <p key={part.component}>
        <strong>{part.component}</strong> · {part.attended} × {weightLabel(policy.weights[part.component])} = {score(part.weightedAttended)} attended
        {' · '}{part.conducted} × {weightLabel(policy.weights[part.component])} = {score(part.weightedConducted)} conducted
      </p>)}
    </div>
    <p><strong>{score(course.stats.attended)} weighted attended ÷ {score(course.stats.conducted)} weighted conducted = {percent(course.stats.percentage)}</strong></p>
    {course.absent.length > 0 && <p className="muted">No rows for {course.absent.join(', ')} in the selected Attendance Register.</p>}
  </details>;
}

function CombinedTargets({ stats, policy, target }) {
  return <table className="attendance-compact-table">
    <caption>Classes to maintain or reach {target}% combined attendance</caption>
    <thead><tr><th scope="col">Future component</th><th scope="col">May miss</th><th scope="col">Must attend consecutively</th></tr></thead>
    <tbody>{Object.keys(LTPS).map((type) => {
      const limit = weightedClassTargets(stats, decimal(policy.weights[type]));
      return <tr key={type}><th scope="row">{type}</th><td>{limit ? String(limit.misses) : '—'}</td>
        <td>{limit ? limit.needed === null ? 'Unreachable' : String(limit.needed) : '—'}</td></tr>;
    })}</tbody>
  </table>;
}

function CourseAttendance({ course, policy, profile, target, timetable, period }) {
  const stats = course.stats;
  const reason = course.missing.length ? `ERP did not return counts for scheduled components: ${course.missing.join(', ')}.`
    : course.ambiguous ? 'Multiple records cover the same component. Review the ERP rows before combining them.'
      : !policy ? 'Weighted attendance policy unavailable.' : stats ? 'No classes have been conducted.' : 'Some component counts are unavailable.';
  return <article className="course-card attendance-course">
    <div className="course-heading"><span className="course-title"><span className="badge code">{course.code}</span>
      <strong>{course.name || course.code}</strong></span>
      <span className={`course-score ${attendanceTone(stats)}`}><strong>{percent(stats?.percentage)}</strong>
        <small>{stats?.onTarget === true ? 'At or above target' : stats?.onTarget === false ? 'Below target' : 'Weighted attendance'}</small></span></div>
    <div className="course-content">
      {stats?.percentage && <div className={attendanceTone(stats)}>
        <progress value={progress(stats.percentage)} max="100" aria-label={`${course.code} weighted attendance`} />
        <small>Target {target || '—'}%</small>
      </div>}
      {!stats?.percentage && <p className="muted">{reason}</p>}
      <div className="attendance-component-summary">
        {course.parts.map((part) => <p key={recordKey(part)}>
          <strong>{part.component}</strong> <span>{part.attended ?? '—'}/{part.conducted ?? '—'} · {percent(part.percentage)}
            {part.weight && ` · Weight ${weightLabel(policy.weights[part.component])}`}</span>
        </p>)}
      </div>
      {!!stats?.ratio && <CombinedTargets {...{ stats, policy, target }} />}
      {stats && <WeightedPlan {...{ course, policy, target, timetable, period }} />}
      {stats && <WeightedBreakdown {...{ course, policy, profile }} />}
      <details className="academic-disclosure">
        <summary>View Attendance Details</summary>
        {course.records.filter(({ component }) => component === 'Total').map((record) => <p key={JSON.stringify(record)}>
          ERP-reported course attendance · {record.reported_percentage == null ? '—' : `${record.reported_percentage}%`}
        </p>)}
        {course.parts.map((record) => <ComponentAttendance key={recordKey(record)} {...{ record, target }} />)}
        {!course.records.length && <p>ERP returned no register rows for this course.</p>}
      </details>
    </div>
  </article>;
}

export function Attendance({ data, summary, profile, policy, timetable, target, setTarget, onRefresh, refreshing }) {
  const { courses, above, below, overall, comparable } = summary;
  return <>
    <div className="view-heading">
      <div><strong>{profile?.department ?? 'Department unavailable'}</strong>
        <small>{policyLabel(policy, profile)}</small></div>
      <label className="target-input">Attendance target (%)
        <input type="number" min="0.01" max="100" step="any" value={target} onChange={(e) => setTarget(e.target.value)} />
      </label>
      <button type="button" className="secondary" onClick={onRefresh} disabled={refreshing}>Refresh attendance</button>
    </div>
    <p className="muted">LTPS weights are application-configured and are not independently verified university policy.</p>
    <div className="course-metrics">
      <div><span>At or above target</span><strong>{overall?.ratio ? above.length : '—'}</strong></div>
      <div><span>Below target</span><strong>{overall?.ratio ? below.length : '—'}</strong></div>
      <div><span>Overall weighted attendance{overall && ` · ${comparable}/${courses.length} subjects`}</span><strong>{percent(overall?.percentage)}</strong></div>
    </div>
    {!courses.length && <p className="empty-panel">{data?.attendance ? 'ERP returned no attendance rows for this period.' : 'No verified attendance records are available for this period.'}</p>}
    <div className="course-list">{courses.map((course) => <CourseAttendance
      key={JSON.stringify([data?.academic_year, data?.semester, course.code])}
      {...{ course, policy, profile, target, timetable }} period={data} />)}</div>
    <PersonalAttendance target={target} />
    <details className="academic-disclosure"><summary>How attendance is calculated</summary>
      <p>Combined attendance divides the sum of weighted attended classes by the sum of weighted conducted classes. Each component keeps its own counts, ERP percentage, and Tcbr. Combined projections assume the other components stay at their current counts.</p></details>
  </>;
}
