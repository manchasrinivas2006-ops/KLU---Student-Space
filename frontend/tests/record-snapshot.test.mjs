import assert from 'node:assert/strict';
import test from 'node:test';
import { makeSnapshot, parseSnapshot, normalizeSnapshot } from '../src/record-snapshot.mjs';
import { attendancePolicy } from '../src/attendance-policy.mjs';
import { assessmentRows, summarizeAttendance, summarizeInternals } from '../src/calculations.mjs';
import { scheduleEntriesForDay } from '../src/timetable.mjs';
const period = { academic_year: '2026-2027', semester: 'Odd Sem' };
const fixture = () => ({
  data: { ...period, student_name: 'Private Name', password: 'not part of export',
    courses: [{ code: 'DEMO', name: 'Example course', marks: [
      { assessment_name: 'Quiz', obtained_marks: '8', maximum_marks: '10', question_marks: { Q1: '8' } },
    ] }], attendance: [{ course_code: 'DEMO', component: 'L', conducted: 20, attended: 17 },
      { course_code: 'DEMO', component: 'T', conducted: 4, attended: 4 }] },
  timetable: { ...period, entries: [{ day: 'Monday', course_code: 'DEMO', class_type: 'L', start_period: 3, end_period: 4 }] },
  profile: { department: 'CSE-1', campus: 'KLVZA', regulation: 'R25', student_id: 'not part of export' },
  refreshedAt: new Date('2026-12-06T12:00:00Z'),
});
test('export and import retain academic records only and never claim live verification', () => {
  const exported = makeSnapshot(fixture());
  const json = JSON.stringify(exported);
  assert(!json.includes('Private Name'));
  assert(!json.includes('password'));
  assert(!json.includes('student_id'));
  assert.deepEqual(parseSnapshot(json), exported);
  assert.equal(exported.data.course_list_verified, false);
  assert.equal(exported.timetable.timings_verified, false);
  assert.equal(exported.data.courses[0].marks[0].question_marks.Q1, '8');
  assert.equal(attendancePolicy(exported.profile).id, 'klvza-cse-1');
  const [entry] = scheduleEntriesForDay(exported.timetable, 'Monday', exported.profile.campus);
  assert.equal(entry.start_time, '09:20');
  assert.equal(entry.end_time, '11:00');
});
test('reject malformed snapshots and impossible attendance or timetable periods', () => {
  assert.throws(() => parseSnapshot('not-json'), /not valid JSON/);
  assert.throws(() => parseSnapshot('{}'), /unsupported/);
  assert.throws(() => parseSnapshot(' '.repeat(2 * 1024 * 1024 + 1)), /exceeds/);
  const x = fixture();
  x.data.attendance[0].attended = 100;
  assert.throws(() => makeSnapshot(x), /attended exceeds conducted/);
  const y = fixture();
  y.timetable.entries[0].end_period = 9999999;
  assert.throws(() => makeSnapshot(y), /end period/);
  const z = fixture();
  z.timetable.semester = 'Even Sem';
  assert.throws(() => makeSnapshot(z), /timetable academic period/);
});
test('supports partial records without inventing missing attendance or timetable', () => {
  const x = fixture();
  x.data.attendance = null;
  x.timetable = null;
  const snap = makeSnapshot(x);
  assert.equal(snap.data.attendance, null);
  assert.equal(snap.timetable, null);
  assert.deepEqual(normalizeSnapshot(snap), snap);
});
test('manual spreadsheet rows populate the same dashboard format', async () => {
  const { snapshotFromRows } = await import('../src/record-snapshot.mjs');
  const values = { year: '2026-2027', semester: 'Odd Sem', campus: 'KLVZA', department: 'CSE-1', regulation: 'R25',
    attendance: 'DEMO\tL\t17\t20', timetable: 'Monday\tDEMO\tL\t3\t4\tR101\tS-1', marks: 'DEMO\tQuiz\t8\t10\t5' };
  const result = snapshotFromRows(values);
  assert.equal(result.data.attendance[0].attended, 17);
  assert.equal(result.timetable.entries[0].period_count, 2);
  assert.equal(result.data.courses[0].marks[0].obtained_marks, '8');
  assert.throws(() => snapshotFromRows({ ...values, attendance: 'bad' }), /expected 4/);
});

test('importing records preserves evaluation weights, negative mark handling and the exact 85% target', () => {
  const exported = fixture();
  const [course] = exported.data.courses;
  course.plan = {
    complete: true, internal_weightage: '10', components: [
      { name: 'Quiz', maximum_marks: '10', weightage: '5' },
      { name: 'Lab', maximum_marks: '10', weightage: '5' },
    ],
  };
  course.marks.push({ assessment_name: 'Lab', obtained_marks: '-1', weighted_marks: '-1' });
  exported.data.attendance = [exported.data.attendance[0]];
  const imported = parseSnapshot(JSON.stringify(makeSnapshot(exported)));
  const [importedCourse] = imported.data.courses;
  const rows = assessmentRows(importedCourse);
  assert.equal(rows.find((row) => row.name === 'Lab').weighted, null);
  assert.deepEqual(summarizeInternals(rows, importedCourse.plan), summarizeInternals(assessmentRows(course), course.plan));

  const summarize = ({ data, timetable, profile }) => summarizeAttendance(data, '85', attendancePolicy(profile), timetable);
  const attendance = summarize(imported).overall;
  assert.equal(attendance?.onTarget, true);
  assert.deepEqual(attendance, summarize(exported).overall);
});
