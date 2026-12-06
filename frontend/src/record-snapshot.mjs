// A portable, browser-only copy of academic records. Never include login details.
export const SNAPSHOT_MAX_BYTES = 2 * 1024 * 1024;
const fail = (field) => { throw new Error('Invalid academic record: ' + field); };
const object = (v, field) => v && typeof v === 'object' && !Array.isArray(v) ? v : fail(field);
const string = (v, field, required = false) => {
  if (v == null && !required) return null;
  if (typeof v !== 'string' || v.length > 2000 || (required && !v.trim())) fail(field);
  return v;
};
const fields = (v, names) => Object.fromEntries(names.split(' ').map((key) => [key, string(v[key], key)]));
const array = (v, field, fn, max = 1000) => {
  if (!Array.isArray(v) || v.length > max) fail(field);
  return v.map(fn);
};
const count = (v, field, max = 1000000) => {
  if (v == null) return null;
  if (!Number.isSafeInteger(v) || v < 0 || v > max) fail(field);
  return v;
};
const list = (v, field) => array(v, field, (x) => string(x, field, true));
const mark = (input) => {
  const v = object(input, 'mark');
  const questionMarks = object(v.question_marks ?? {}, 'question marks');
  const questions = Object.entries(questionMarks);
  if (questions.length > 200) fail('question marks');
  return { ...fields(v, 'course_code course_name assessment_name maximum_marks obtained_marks weighted_marks weightage status'),
    question_marks: Object.fromEntries(questions.map(([key, value]) => [string(key, 'question name', true), string(value, 'question mark')])) };
};
const plan = (input) => {
  if (input == null) return null;
  const v = object(input, 'evaluation plan');
  return { ...fields(v, 'source course_code course_name internal_weightage external_weightage rule'),
    complete: v.complete === true,
    components: array(v.components, 'evaluation components', (item) => {
      const c = object(item, 'evaluation component');
      return { ...fields(c, 'maximum_marks weightage evaluation_type rule'), name: string(c.name, 'component name', true) };
    }) };
};
const course = (input) => {
  const v = object(input, 'course');
  return { code: string(v.code, 'course code', true), name: string(v.name, 'course name'),
    assessments: list(v.assessments ?? [], 'assessments'), marks: array(v.marks ?? [], 'marks', mark),
    plan: plan(v.plan), handout_available: v.handout_available === true };
};
const attendance = (input) => {
  const v = object(input, 'attendance');
  const conducted = count(v.conducted, 'conducted'), attended = count(v.attended, 'attended');
  if (conducted != null && attended != null && attended > conducted) fail('attended exceeds conducted');
  return { ...fields(v, 'course_name section academic_year semester erp_year erp_semester from_date reported_percentage'),
    course_code: string(v.course_code, 'course code', true), component: string(v.component, 'component', true),
    conducted, attended, absent: count(v.absent, 'absent'), tcbr: count(v.tcbr, 'tcbr'), remaining: count(v.remaining, 'remaining') };
};
const entry = (input) => {
  const v = object(input, 'timetable entry');
  const day = string(v.day, 'day', true);
  if (!['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].includes(day)) fail('day');
  const start = count(v.start_period, 'start period', 30), end = count(v.end_period, 'end period', 30);
  if (!start || !end || end < start) fail('period range');
  const startTime = string(v.start_time, 'start time'), endTime = string(v.end_time, 'end time');
  if ((startTime || endTime) && (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(startTime ?? '') ||
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(endTime ?? '') || startTime >= endTime)) fail('class time');
  return { ...fields(v, 'course_name section room'), day, course_code: string(v.course_code, 'course code', true),
    class_type: string(v.class_type, 'class type', true), start_period: start, end_period: end,
    period_count: end - start + 1, start_time: startTime, end_time: endTime };
};
const date = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(Date.parse(v))) fail('calendar date');
  return v;
};
const calendar = (input) => {
  if (input == null) return null;
  const v = object(input, 'calendar');
  const starts_on = date(v.starts_on), ends_on = date(v.ends_on);
  if (starts_on > ends_on) fail('calendar range');
  return { starts_on, ends_on, exceptions: array(v.exceptions ?? [], 'exceptions', date, 500) };
};
export function normalizeSnapshot(input) {
  const s = object(input, 'file');
  if (s.format !== 'klu-st-academic-records' || s.version !== 1) fail('unsupported file format');
  const d = object(s.data, 'academic data');
  const academic_year = string(d.academic_year, 'academic year', true), semester = string(d.semester, 'semester', true);
  const courses = array(d.courses, 'courses', course, 200);
  const records = d.attendance == null ? null : array(d.attendance, 'attendance', attendance);
  const data = { academic_year, semester, courses, attendance: records, course_list_verified: false,
    warnings: ['Imported records are a student-provided snapshot, not a live or independently verified ERP response.'] };
  let timetable = null;
  if (s.timetable != null) {
    const t = object(s.timetable, 'timetable');
    if (t.academic_year !== academic_year || t.semester !== semester) fail('timetable academic period');
    const entries = array(t.entries, 'entries', entry);
    timetable = { academic_year, semester, entries,
      periods: [...new Set(entries.flatMap(e => Array.from({ length: e.period_count }, (_, i) => e.start_period + i)))].sort((a,b) => a-b),
      timings_verified: false, calendar: null, warnings: ['Imported weekly timetable. Check current teaching dates and any changes in ERP.'] };
    // Do not assert verified calendar or timings for records supplied by a visitor.
    calendar(t.calendar);
  }
  const profile = s.profile == null ? null : fields(object(s.profile, 'profile'), 'department campus regulation');
  const captured = s.captured_at == null ? null : string(s.captured_at, 'capture date');
  if (captured && !Number.isFinite(Date.parse(captured))) fail('capture date');
  return { format: 'klu-st-academic-records', version: 1, captured_at: captured, data, timetable, profile };
}
export function parseSnapshot(raw) {
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > SNAPSHOT_MAX_BYTES) fail('file exceeds 2 MB');
  let value;
  try { value = JSON.parse(raw); } catch { fail('not valid JSON'); }
  return normalizeSnapshot(value);
}
export function makeSnapshot({ data, timetable, profile, refreshedAt }) {
  return normalizeSnapshot({ format: 'klu-st-academic-records', version: 1,
    captured_at: refreshedAt ? refreshedAt.toISOString() : null, data, timetable, profile });
}
export function downloadSnapshot(snapshot, filename = 'klu-st-academic-records.json') {
  const payload = JSON.stringify(normalizeSnapshot(snapshot), null, 2);
  if (new TextEncoder().encode(payload).length > SNAPSHOT_MAX_BYTES) fail('file exceeds 2 MB');
  const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url; link.download = filename; document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Plain tab-separated input lets students type or paste rows from a spreadsheet.
export function snapshotFromRows(values) {
  const rows = (raw, length, label) => {
    if (typeof raw !== 'string' || raw.length > 250000) fail(label);
    return raw.trim() ? raw.split(/\r?\n/).filter(line => line.trim()).map((line, i) => {
      const cells = line.split('\t').map(cell => cell.trim());
      if (cells.length !== length) fail(label + ' row ' + (i + 1) + ': expected ' + length + ' tab-separated columns');
      return cells;
    }) : [];
  };
  const number = (v) => /^\d+$/.test(v) ? Number(v) : fail('class count or period');
  const period = { academic_year: values.year.trim(), semester: values.semester };
  const records = rows(values.attendance, 4, 'attendance').map(([course_code, component, attended, conducted]) => ({
    ...period, course_code, component, attended: number(attended), conducted: number(conducted),
  }));
  const entries = rows(values.timetable, 7, 'timetable').map(([day, course_code, class_type, start, end, room, section]) => ({
    day, course_code, class_type, start_period: number(start), end_period: number(end), room, section,
  }));
  const courses = new Map();
  for (const [code, assessment_name, obtained_marks, maximum_marks, weightage] of rows(values.marks, 5, 'marks')) {
    if (!courses.has(code)) courses.set(code, { code, assessments: [], marks: [] });
    const course = courses.get(code);
    course.assessments.push(assessment_name);
    course.marks.push({ course_code: code, assessment_name, obtained_marks, maximum_marks, weightage });
  }
  if (!records.length && !entries.length && !courses.size) fail('enter at least one academic record');
  return normalizeSnapshot({
    format: 'klu-st-academic-records', version: 1, captured_at: new Date().toISOString(),
    data: { ...period, courses: [...courses.values()], attendance: records.length ? records : null },
    timetable: entries.length ? { ...period, entries } : null,
    profile: { department: values.department, campus: values.campus, regulation: values.regulation },
  });
}
