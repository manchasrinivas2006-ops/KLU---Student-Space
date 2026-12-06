import { useMemo, useState } from 'react';
import { ATTENDANCE_POLICIES, DEFAULT_ATTENDANCE_TARGET, LTPS } from './attendance-policy.mjs';
import { decimal, formatNumber } from './calculations.mjs';
import {
  addScores, calculateWeightedMarks, formatPublicScore, publicAttendance, publicRecovery, publicWeightedAttendance,
} from './public-calculations.mjs';

function NumberField({ label, value, onChange, min = '0', step = '1', required = false, ...props }) {
  return <label className="public-field">{label}
    <input type="number" inputMode="decimal" min={min} step={step} value={value}
      onChange={(event) => onChange(event.target.value)} required={required} {...props} />
  </label>;
}

function Result({ children, tone = '' }) {
  return <div className={`tool-result ${tone}`} aria-live="polite">{children}</div>;
}

function AttendanceCalculator() {
  const [attended, setAttended] = useState('');
  const [conducted, setConducted] = useState('');
  const [target, setTarget] = useState(DEFAULT_ATTENDANCE_TARGET);
  const result = attended !== '' && conducted !== '' ? publicAttendance(attended, conducted, target) : null;
  return <section className="tool-card" id="attendance-calculator">
    <div><p className="public-kicker">01 · ATTENDANCE</p><h3>Attendance percentage</h3>
      <p>Enter the classes you attended and the total classes conducted. The result is a manual estimate.</p></div>
    <div className="tool-fields">
      <NumberField label="Classes attended" value={attended} onChange={setAttended} required />
      <NumberField label="Classes conducted" value={conducted} onChange={setConducted} required />
      <NumberField label="Target (%)" value={target} onChange={setTarget} min="0.01" max="100" step="any" required />
    </div>
    {result ? <Result><strong>{formatPublicScore(result.percentage)}%</strong> attendance
      <span>{result.onTarget ? 'At or above your selected target.' : `${result.needed === null ? 'A 100% target cannot be recovered after an absence.' : `${result.needed} consecutive attended classes needed to reach ${target}%.`}`}</span>
    </Result> : <p className="tool-hint">Enter whole class counts where attended is no greater than conducted.</p>}
    <p className="formula-note">Formula: attended classes ÷ conducted classes × 100.</p>
  </section>;
}

function WeightedAttendanceCalculator() {
  const [target, setTarget] = useState(DEFAULT_ATTENDANCE_TARGET);
  const [policyId, setPolicyId] = useState(ATTENDANCE_POLICIES[1].id);
  const [values, setValues] = useState(() => Object.fromEntries(Object.keys(LTPS).map((type) =>
    [type, { attended: '', conducted: '' }])));
  const update = (type, key, value) => setValues((current) => ({
    ...current, [type]: { ...current[type], [key]: value },
  }));
  const ready = Object.values(values).every(({ attended, conducted }) => attended !== '' && conducted !== '');
  const result = ready ? publicWeightedAttendance(values, target, policyId) : null;
  return <section className="tool-card" id="weighted-attendance-calculator">
    <div><p className="public-kicker">02 · LTPS ESTIMATE</p><h3>Weighted LTPS attendance</h3>
      <p>Enter attended and conducted counts for each component. Select a weight set only if it matches the policy you have verified.</p></div>
    <label className="public-field">Weight set
      <select value={policyId} onChange={(event) => setPolicyId(event.target.value)}>
        {ATTENDANCE_POLICIES.map((policy) => <option key={policy.id} value={policy.id}>
          {policy.id === 'klvza-cse-1' ? 'KLVZA CSE-1 application-configured estimate' : 'Standard application-configured estimate'}
        </option>)}
      </select>
    </label>
    <div className="weighted-attendance-fields">
      <div className="weighted-attendance-header"><span>Component</span><span>Attended</span><span>Conducted</span></div>
      {Object.keys(LTPS).map((type) => <div className="weighted-attendance-row" key={type}>
        <strong>{type}</strong>
        <input aria-label={`${type} classes attended`} type="number" min="0" step="1" value={values[type].attended}
          onChange={(event) => update(type, 'attended', event.target.value)} />
        <input aria-label={`${type} classes conducted`} type="number" min="0" step="1" value={values[type].conducted}
          onChange={(event) => update(type, 'conducted', event.target.value)} />
      </div>)}
    </div>
    <div className="tool-fields"><NumberField label="Target (%)" value={target} onChange={setTarget} min="0.01" max="100" step="any" required /></div>
    {result ? <Result><strong>{formatPublicScore(result.percentage)}%</strong> estimated weighted attendance
      <span>{result.onTarget ? 'At or above target.' : 'Below your selected target.'}</span></Result>
      : <p className="tool-hint">Provide whole attended and conducted counts for all four components.</p>}
    <p className="formula-note">Formula: sum of (component attended × selected weight) ÷ sum of (component conducted × selected weight) × 100. Weights are application-configured estimates, not verified university policy.</p>
  </section>;
}

function RecoveryCalculator() {
  const [attended, setAttended] = useState('');
  const [conducted, setConducted] = useState('');
  const [remaining, setRemaining] = useState('');
  const [target, setTarget] = useState(DEFAULT_ATTENDANCE_TARGET);
  const result = attended !== '' && conducted !== ''
    ? publicRecovery(attended, conducted, target, remaining, '', '') : null;
  return <section className="tool-card" id="attendance-recovery-calculator">
    <div><p className="public-kicker">03 · PLAN AHEAD</p><h3>Attendance recovery</h3>
      <p>Estimate how many consecutive classes you need to attend to recover a chosen target.</p></div>
    <div className="tool-fields">
      <NumberField label="Classes attended" value={attended} onChange={setAttended} required />
      <NumberField label="Classes conducted" value={conducted} onChange={setConducted} required />
      <NumberField label="Classes remaining (optional)" value={remaining} onChange={setRemaining} />
      <NumberField label="Target (%)" value={target} onChange={setTarget} min="0.01" max="100" step="any" required />
    </div>
    {result?.beyondSchedule ? <Result tone="warning">This plan exceeds the remaining schedule.</Result>
      : result ? <Result><strong>{result.needed === null ? 'Not recoverable' : String(result.needed)}</strong>
        {result.needed === 1n ? ' class needed to reach target' : ' consecutive classes needed to reach target'}
        <span>{!result.attainable ? 'This target is not attainable within the remaining classes.' : result.onTarget ? 'Your current count already meets the target.' : 'Assumes every future class is attended.'}</span></Result>
        : <p className="tool-hint">Enter whole class counts and a target from 0.01 to 100%.</p>}
    <p className="formula-note">Uses the same exact threshold calculation as the KLU ST attendance planner. This is a forecast, not an official attendance record.</p>
  </section>;
}

function WeightedMarksTool() {
  const [obtained, setObtained] = useState('');
  const [maximum, setMaximum] = useState('');
  const [weight, setWeight] = useState('');
  const result = obtained !== '' && maximum !== '' && weight !== ''
    ? calculateWeightedMarks(obtained, maximum, weight) : null;
  return <section className="tool-card" id="weighted-marks-calculator">
    <div><p className="public-kicker">04 · MARKS</p><h3>Weighted marks calculator</h3>
      <p>Calculate a component’s contribution to a larger assessment total.</p></div>
    <div className="tool-fields">
      <NumberField label="Marks obtained" value={obtained} onChange={setObtained} step="any" required />
      <NumberField label="Maximum marks" value={maximum} onChange={setMaximum} min="0.01" step="any" required />
      <NumberField label="Component weight (marks)" value={weight} onChange={setWeight} step="any" required />
    </div>
    {result ? <Result><strong>{formatPublicScore(result)}</strong> weighted marks</Result>
      : obtained || maximum || weight ? <Result tone="warning">Use non-negative marks, a maximum above zero, and marks obtained no greater than the maximum.</Result>
        : <p className="tool-hint">The result appears when all fields contain valid values.</p>}
    <p className="formula-note">Formula: (marks obtained ÷ maximum marks) × component weight.</p>
  </section>;
}

function InternalMarksTool() {
  const [rows, setRows] = useState([{ id: 1, name: '', obtained: '', maximum: '', weight: '' }]);
  const nextId = rows.length + 1;
  const contributions = rows.map((row) => calculateWeightedMarks(row.obtained, row.maximum, row.weight));
  const complete = rows.length > 0 && contributions.every(Boolean);
  const total = complete ? addScores(contributions) : null;
  const totalWeight = complete ? addScores(rows.map(({ weight }) => decimal(weight))) : null;
  function update(id, key, value) {
    setRows((current) => current.map((row) => row.id === id ? { ...row, [key]: value } : row));
  }
  return <section className="tool-card" id="internal-marks-calculator">
    <div><p className="public-kicker">05 · ASSESSMENTS</p><h3>Internal marks calculator</h3>
      <p>Add assessment components to estimate the sum of their weighted contributions.</p></div>
    <div className="manual-assessments">
      {rows.map((row, index) => <fieldset className="manual-assessment" key={row.id}>
        <legend>Assessment {index + 1}</legend>
        <label className="public-field">Label (optional)<input value={row.name} onChange={(event) => update(row.id, 'name', event.target.value)} maxLength="80" /></label>
        <div className="tool-fields">
          <NumberField label="Obtained" value={row.obtained} onChange={(value) => update(row.id, 'obtained', value)} step="any" required />
          <NumberField label="Maximum" value={row.maximum} onChange={(value) => update(row.id, 'maximum', value)} min="0.01" step="any" required />
          <NumberField label="Weight" value={row.weight} onChange={(value) => update(row.id, 'weight', value)} step="any" required />
        </div>
        {rows.length > 1 && <button className="public-button quiet" type="button" onClick={() => setRows((current) => current.filter(({ id }) => id !== row.id))}>Remove assessment</button>}
      </fieldset>)}
    </div>
    <button className="public-button quiet" type="button" onClick={() => setRows((current) => [...current, {
      id: Math.max(nextId, ...current.map(({ id }) => id + 1)), name: '', obtained: '', maximum: '', weight: '',
    }])}>Add assessment</button>
    {total ? <Result><strong>{formatPublicScore(total)}</strong> estimated weighted marks
      <span>Across {rows.length} component{rows.length === 1 ? '' : 's'} · {formatPublicScore(totalWeight)} total weight provided.</span></Result>
      : <p className="tool-hint">Complete each component. Inputs remain in this page and are not submitted.</p>}
    <p className="formula-note">Each component is calculated as (obtained ÷ maximum) × weight, then contributions are added. This calculator does not reproduce any unpublished university grading rule.</p>
  </section>;
}

function StudyTimetablePlanner() {
  const [subjects, setSubjects] = useState('');
  const [days, setDays] = useState('5');
  const [hours, setHours] = useState('2');
  const plan = useMemo(() => {
    const names = subjects.split(/\r?\n/).map((name) => name.trim()).filter(Boolean).slice(0, 20);
    const parsedDays = Number(days);
    const parsedHours = Number(hours);
    if (!names.length || !Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > 7
      || !Number.isFinite(parsedHours) || parsedHours <= 0 || parsedHours > 16) return null;
    const blocksPerDay = Math.min(names.length, 3);
    const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const studyDays = Array.from({ length: parsedDays }, (_, day) => ({
      name: dayNames[day],
      subjects: Array.from({ length: blocksPerDay }, (_, block) => names[(day * blocksPerDay + block) % names.length]),
    }));
    return { names, weeklyHours: parsedDays * parsedHours, perSubject: parsedDays * parsedHours / names.length,
      perBlock: parsedHours / blocksPerDay, days: parsedDays, studyDays };
  }, [subjects, days, hours]);
  return <section className="tool-card" id="study-timetable-planner">
    <div><p className="public-kicker">06 · WEEKLY ROUTINE</p><h3>Study timetable planner</h3>
      <p>Make a simple weekly study-hours budget using your own subject list.</p></div>
    <label className="public-field">Subjects, one per line
      <textarea rows="4" value={subjects} onChange={(event) => setSubjects(event.target.value)} maxLength="1000"
        placeholder={'Calculus\\nProgramming\\nPhysics lab'} /></label>
    <div className="tool-fields">
      <NumberField label="Study days per week" value={days} onChange={setDays} min="1" max="7" />
      <NumberField label="Available hours per study day" value={hours} onChange={setHours} min="0.25" max="16" step="0.25" />
    </div>
    {plan ? <div className="planner-result"><p>{plan.weeklyHours} study hours across {plan.days} days · about {formatNumber(decimal(String(plan.perSubject)))} hours per subject per week</p>
      <ul>{plan.studyDays.map((day) => <li key={day.name}><span>{day.name}: {day.subjects.join(' · ')}</span>
        <strong>{formatNumber(decimal(String(plan.perBlock)))} hrs / block</strong></li>)}</ul>
      <small>Distribute these blocks across your selected days and leave breaks between demanding subjects.</small></div>
      : <p className="tool-hint">Add at least one subject and valid hours to create a balanced time budget.</p>}
    <p className="formula-note">A rotating set of up to three subjects is placed into each study day, with available hours divided among that day’s blocks. The weekly estimate divides available study time across subjects. This is a planning aid, not a calendar booking.</p>
  </section>;
}

function ExamPreparationPlanner() {
  const [examDate, setExamDate] = useState('');
  const [topics, setTopics] = useState('');
  const [hours, setHours] = useState('2');
  const plan = useMemo(() => {
    const daysLeft = examDate ? Math.ceil((new Date(`${examDate}T00:00:00`) - new Date(new Date().toDateString())) / 86400000) : 0;
    const topicCount = Number(topics);
    const hoursPerDay = Number(hours);
    if (!daysLeft || !Number.isInteger(topicCount) || topicCount < 1 || topicCount > 10000
      || !Number.isFinite(hoursPerDay) || hoursPerDay <= 0 || hoursPerDay > 16) return null;
    return { daysLeft, topicCount, hoursPerDay, totalHours: daysLeft * hoursPerDay,
      topicsPerDay: topicCount / daysLeft, hoursPerTopic: daysLeft * hoursPerDay / topicCount };
  }, [examDate, topics, hours]);
  return <section className="tool-card" id="exam-preparation-planner">
    <div><p className="public-kicker">07 · EXAM PREPARATION</p><h3>Exam preparation planner</h3>
      <p>Estimate a steady daily pace from the exam date, topics remaining, and hours you can study.</p></div>
    <div className="tool-fields">
      <label className="public-field">Exam date<input type="date" value={examDate} onChange={(event) => setExamDate(event.target.value)} /></label>
      <NumberField label="Topics remaining" value={topics} onChange={setTopics} min="1" max="10000" required />
      <NumberField label="Study hours per day" value={hours} onChange={setHours} min="0.25" max="16" step="0.25" />
    </div>
    {plan ? <Result><strong>{plan.daysLeft} days</strong> until your exam
      <span>Budget about {formatNumber(decimal(String(plan.topicsPerDay)))} topics/day and {formatNumber(decimal(String(plan.hoursPerTopic)))} hours/topic at your current pace ({plan.totalHours} total study hours).</span></Result>
      : <p className="tool-hint">Choose a future date and enter a positive topic count and daily study time.</p>}
    <p className="formula-note">Total available hours = days remaining × hours per day. The estimate does not include rest days or topic difficulty; adjust it to fit your schedule.</p>
  </section>;
}

export function PublicTools({ consent }) {
  return <div className="public-content tools-page">
    <header className="public-page-heading"><p className="public-kicker">PRACTICAL STUDENT TOOLS</p><h1>KL University student calculators and planners</h1>
      <p>Use your own figures in your browser. The tools do not request ERP credentials or transmit your inputs. Results are educational estimates, not official academic records.</p></header>
    <div className="tools-layout">
      <nav className="tools-index" aria-label="Student tools">
        <a href="#attendance-calculator">Attendance percentage</a>
        <a href="#weighted-attendance-calculator">Weighted LTPS attendance</a>
        <a href="#attendance-recovery-calculator">Attendance recovery</a>
        <a href="#internal-marks-calculator">Internal marks</a>
        <a href="#weighted-marks-calculator">Weighted marks</a>
        <a href="#study-timetable-planner">Study timetable</a>
        <a href="#exam-preparation-planner">Exam preparation</a>
      </nav>
      <div className="tool-list">
        <AttendanceCalculator />
        <WeightedAttendanceCalculator />
        <RecoveryCalculator />
        <InternalMarksTool />
        <WeightedMarksTool />
        <StudyTimetablePlanner />
        <ExamPreparationPlanner />
      </div>
    </div>
    <p className="tools-disclaimer">All results are educational estimates. For official values and department-specific rules, check current university information. Nothing on this page is an official academic record.</p>
  </div>;
}
