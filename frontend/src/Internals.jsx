import { useRef, useState } from 'react';
import { assessmentRows, formatInternalTotal, formatNumber as score, progress, summarizeInternals } from './calculations.mjs';

const percentage = (number) => number ? `${score(number)}%` : '—';
const weight = (number) => score(number, number?.[1] === 1n ? 0 : 2);
const displayMark = (value) => value && /^-\d/.test(String(value).trim()) ? '—' : value || '—';

function AssessmentTable({ rows }) {
  return <table className="academic-table">
    <thead><tr><th scope="col">Assessment</th><th scope="col">Obtained marks</th><th scope="col">Max marks</th>
      <th scope="col">Weight</th><th scope="col">Weighted marks</th><th scope="col">Status</th></tr></thead>
    <tbody>{rows.map((row) => <tr key={row.id}>
      <th scope="row">
        {row.name}
        {row.type && <span className="badge type-badge">{row.type}</span>}
        {row.issue && <small className="warning-text">{row.issue}</small>}
        {row.marks.length > 1 && <details><summary>ERP rows</summary><ul>{row.marks.map((mark, i) =>
          <li key={i}>{displayMark(mark.obtained_marks)} / {displayMark(mark.maximum_marks)}{mark.status && ` · ${mark.status}`}
            {mark.weighted_marks && ` · ERP weighted ${displayMark(mark.weighted_marks)}`}</li>)}</ul></details>}
        {row.questionRows.length > 0 && <details className="question-details">
          <summary>Question-wise marks</summary>
          <ul className="question-mark-list">{row.questionRows.map((question) => <li key={question.name}>
            <span>{question.name}</span>
            <strong>{question.excluded || question.value === null ? '—' : question.marks !== null ? question.value : question.value}</strong>
            {question.status && <small>Status</small>}
          </li>)}</ul>
        </details>}
      </th>
      <td data-label="Obtained marks">{row.displayRawText || '—'}</td>
      <td data-label="Max marks">{weight(row.maximum)}</td>
      <td data-label="Weight">{weight(row.weight)}</td>
      <td data-label="Weighted marks"><strong>{score(row.weighted)}</strong>
        {row.provisionalWeighted !== null && <small>
          {row.calculationRule && <>{row.calculationRule}<br /></>}
          ({score(row.calculationRaw)} ÷ {weight(row.maximum)}) × {weight(row.weight)} = {score(row.provisionalWeighted)}
        </small>}</td>
      <td data-label="Status"><span className={`badge ${row.displayStatus === 'Finalized' ? 'good' : row.displayStatus === 'Pending' ? 'caution' : row.autoCalculated ? 'provisional' : row.awaitingWeightage ? 'awaiting-weightage' : 'neutral'}`}>
        {row.displayStatus}</span>
        {row.officialStatus && <small>{row.officialStatus}</small>}</td>
    </tr>)}</tbody>
  </table>;
}

function CourseInternals({ course, rows, total, subjectStyle }) {
  return <details className="course-card">
    <summary className="course-heading">
      <span className="course-title"><span className="badge code">{course.code}</span><strong>{course.name || course.code}</strong>
        <small>{total.postedCount} finalized · {total.provisionalCount} provisional · {total.pendingCount} pending</small></span>
      <span className="course-score internal-score">
        <strong>{total.obtained ? formatInternalTotal(total)
          : total.provisionalCount ? 'Provisional marks'
            : total.postedCount ? 'Marks uploaded' : 'Unavailable'}</strong>
        <small>{total.provisionalCount ? 'Estimated internal marks' : total.partial && total.obtained ? 'Verified internal subtotal' : 'Official finalized internal marks'}</small>
      </span>
    </summary>
    <div className="course-content">
      <div className="course-metrics">
        <div><span>Official finalized marks</span><strong>{weight(total.officialObtained)}</strong></div>
        <div><span>Provisional weighted marks</span><strong>{total.provisionalCount && !total.provisionalObtained ? 'Awaiting weightage' : weight(total.provisionalObtained)}</strong></div>
        <div><span>Estimated combined total</span><strong>{weight(total.obtained)}</strong></div>
        <div><span>Maximum uploaded weightage</span><strong>{weight(total.uploaded)}</strong></div>
        <div><span>Performance on weighted uploads</span><strong>{percentage(total.performance)}</strong></div>
        <div><span>Full internal maximum</span><strong>{weight(total.planned)}</strong></div>
        <div><span>Remaining assessment weight</span><strong>{weight(total.pendingWeight)}</strong></div>
        <div><span>Overall percentage</span><strong>{percentage(total.overallPercentage)}</strong></div>
        {course.plan?.external_weightage != null && <div><span>External weight</span><strong>{course.plan.external_weightage}</strong></div>}
      </div>
      {total.performance && <progress value={progress(total.performance)} max="100" aria-label="Performance on weighted uploads" />}
      {course.plan?.source && <p className="muted">{course.plan.source}</p>}
      {!course.plan && <p className="notice">{course.handout_available ? 'The ERP handout could not be parsed.' : 'A verified ERP evaluation plan is unavailable.'}</p>}
      {total.partial && <p className="notice">Some finalized or provisional raw marks cannot yet be included in the weighted total. Review the assessment rows below.</p>}
      {!total.planned && total.publishedTotal && <p className="notice">Published internal weight {weight(total.publishedTotal)}. The component weights could not be reconciled.</p>}
      {rows.length > 0 && <AssessmentTable rows={rows} />}
    </div>
  </details>;
}

function MarksPredictor({ courses }) {
  const [courseCode, setCourseCode] = useState(courses[0]?.code ?? '');
  const [obtained, setObtained] = useState('');
  const [maximum, setMaximum] = useState('');
  const [weightage, setWeightage] = useState('');
  const course = courses.find(({ code }) => code === courseCode);
  const scoreValue = (value) => {
    const match = String(value).trim().match(/^(\d{1,9})(?:\.(\d{1,8}))?$/);
    if (!match) return null;
    return [BigInt(match[1] + (match[2] || '')), 10n ** BigInt((match[2] || '').length)];
  };
  const marks = scoreValue(obtained);
  const max = scoreValue(maximum);
  const weight = scoreValue(weightage);
  const valid = marks && max && weight && max[0] > 0n && weight[0] >= 0n
    && marks[0] * max[1] <= max[0] * marks[1];
  let predicted = null;
  if (valid) {
    let numerator = marks[0] * max[1] * weight[0];
    let denominator = marks[1] * max[0] * weight[1];
    let a = numerator;
    let b = denominator;
    while (b) [a, b] = [b, a % b];
    predicted = [numerator / a, denominator / a];
  }
  return <details className="academic-disclosure predictor-card">
    <summary>Marks prediction calculator <span className="muted">Practice only · not official ERP marks</span></summary>
    <p className="muted">Estimate a component’s weighted contribution using its raw score, maximum, and weight. This does not change your official marks.</p>
    <div className="prediction-grid">
      <label>Course<select value={courseCode} onChange={(event) => setCourseCode(event.target.value)}>
        {courses.map(({ code, name }) => <option key={code} value={code}>{code}{name ? ` · ${name}` : ''}</option>)}</select></label>
      <label>Obtained marks<input type="number" min="0" step="any" value={obtained} onChange={(event) => setObtained(event.target.value)} /></label>
      <label>Maximum marks<input type="number" min="0.01" step="any" value={maximum} onChange={(event) => setMaximum(event.target.value)} /></label>
      <label>Component weight<input type="number" min="0" step="any" value={weightage} onChange={(event) => setWeightage(event.target.value)} /></label>
    </div>
    {obtained !== '' && maximum !== '' && weightage !== '' && <p className="prediction-result">
      {valid ? <>Estimated weighted marks <strong>{score(predicted)}</strong> <span>· {course?.code}</span></>
        : 'Enter valid non-negative marks, a maximum above zero, and a score no greater than the maximum.'}</p>}
  </details>;
}

function subjectStyle(code) {
  const palette = ['#7dd3c7', '#b6a4ff', '#f0b37e', '#86b9f4', '#e7a3c8', '#c4ce83'];
  let hash = 0;
  for (const char of code) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return { '--subject-accent': palette[hash % palette.length] };
}

export function Internals({ data }) {
  const [copyStatus, setCopyStatus] = useState('');
  const listRef = useRef(null);
  const summaryRows = data.courses.map((course) => {
    const rows = assessmentRows(course);
    return { course, rows, total: summarizeInternals(rows, course.plan) };
  });
  async function copy() {
    const summary = summaryRows.map(({ course, total }) =>
      `${course.code} · ${course.name ?? ''} | Official ${weight(total.officialObtained)} | Provisional ${weight(total.provisionalObtained)} | Estimated combined ${weight(total.obtained)} | ${total.pendingCount} pending`);
    try {
      await navigator.clipboard.writeText([`Internal marks · ${data.academic_year} · ${data.semester}`, ...summary].join('\n'));
      setCopyStatus('Summary copied.');
    } catch {
      setCopyStatus('Could not access the clipboard.');
    }
  }
  return <>
    <div className="view-heading no-print"><div><p className="eyebrow">YOUR ASSESSMENTS</p><p className="muted">Official course totals and assessment breakdowns.</p></div>
      <div className="actions"><button className="secondary" onClick={copy} disabled={!summaryRows.length}>Copy summary</button>
        <button className="secondary" onClick={() => listRef.current?.querySelectorAll('details.course-card').forEach((item) => { item.open = true; })} disabled={!summaryRows.length}>Expand all</button>
        <button className="secondary" onClick={() => listRef.current?.querySelectorAll('details.course-card').forEach((item) => { item.open = false; })} disabled={!summaryRows.length}>Collapse all</button>
        <button className="secondary" onClick={() => window.print()} disabled={!summaryRows.length}>Print / Save PDF</button></div></div>
    {copyStatus && <p className="no-print" role="status">{copyStatus}</p>}
    {!!summaryRows.length && <MarksPredictor courses={data.courses} />}
    <div className="course-list no-print" ref={listRef}>{summaryRows.map(({ course, rows, total }) =>
      <div key={course.code} style={subjectStyle(course.code)}><CourseInternals {...{ course, rows, total }} /></div>)}</div>
    {!data.courses.length && <p className="empty-panel no-print">ERP returned no courses for this period.</p>}
    <div className="print-sheet"><h2>Internal marks summary</h2><p>{data.academic_year} · {data.semester}</p><table>
      <thead><tr><th>Course</th><th>Official marks</th><th>Provisional marks</th><th>Estimated combined</th><th>Uploaded weight</th><th>Pending</th></tr></thead>
      <tbody>{summaryRows.map(({ course, total }) => <tr key={course.code}><th scope="row">{course.code} {course.name}</th>
        <td>{weight(total.officialObtained)}</td><td>{weight(total.provisionalObtained)}</td>
        <td>{weight(total.obtained)}{total.partial && <small>Partial weighted total</small>}</td>
        <td>{weight(total.uploaded)}</td><td>{total.pendingCount}</td></tr>)}</tbody></table></div>
  </>;
}
