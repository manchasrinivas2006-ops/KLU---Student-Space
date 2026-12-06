import assert from 'node:assert/strict';
import test from 'node:test';
import { ATTENDANCE_POLICIES, attendancePolicy } from '../src/attendance-policy.mjs';
import {
  attendanceTone, decimal, formatNumber, simulateWeightedAttendance, summarizeAttendance, weightedClassTargets,
} from '../src/calculations.mjs';
import { upcomingAttendanceClasses } from '../src/timetable.mjs';

const period = { academic_year: '2025-2026', semester: 'Odd Sem' };
const policyFor = (department) => attendancePolicy({ department, campus: 'KLVZA' }, period);
const row = (component, attended, conducted, fields = {}) => ({
  ...period, course_code: 'EX100', component, attended, conducted, ...fields,
});
const sample = [row('L', 25, 29), row('T', 12, 14), row('S', 38, 54)];
const calculate = (rows, group = 'CSE-2', target = '85', timetable = null) =>
  summarizeAttendance({ ...period, attendance: rows }, target, policyFor(group), timetable);

test('uses CSE-1 weights only when KLVZA CSE-1 is positively identified', () => {
  const cse1 = policyFor('CSE-1');
  const standard = policyFor('CSE-2');
  assert.equal(cse1.weights.Tutorial, '1');
  assert.equal(standard.weights.Tutorial, '0.25');
  assert.equal(policyFor('CSE-3'), standard);
  assert.equal(policyFor('CSE-4'), standard);
  assert.equal(policyFor('CSE-5'), standard);
  assert.equal(policyFor('Unknown department'), standard);
  assert.equal(policyFor(undefined), standard);
  assert.equal(policyFor('CSE-10'), standard);
  assert.equal(policyFor('CSE-11'), standard);
  assert.equal(attendancePolicy({ department: 'CSE-1', campus: 'KLH' }), standard);
  assert.equal(attendancePolicy({ department: 'CSE-1' }), standard);
  assert.equal(attendancePolicy({ department: 'KLVZA - CSE-1' }), cse1);
});

test('recognizes normalized CSE-1 department formats and ignores regulation', () => {
  const variants = [
    'KLVZA - CSE-1',
    'KLVZA - CSE 1',
    'KLVZA - Department of Computer Science and Engineering - 1',
    '117 - CSE-1',
    '117 - Department of Computer Science and Engineering - 1',
  ];
  for (const department of variants) {
    assert.equal(attendancePolicy({ campus: 'klvza', department, regulation: 'R25' }).id, 'klvza-cse-1');
  }
  assert.equal(attendancePolicy({ campus: 'KLVZA', department: 'CSE-2', regulation: 'R25' }).weights.Tutorial, '0.25');
  assert.equal(attendancePolicy({ campus: 'KLVZA', department: 'CSE-1', regulation: 'R24' }).weights.Tutorial, '1');
});

test('unknown or missing departments use the standard LTPS weights', () => {
  const expected = { Lecture: '1', Tutorial: '0.25', Practical: '0.5', Skill: '0.25' };
  for (const profile of [
    { campus: 'KLVZA', department: 'Unfamiliar department', regulation: 'R25' },
    { campus: 'KLVZA', department: '' },
    { campus: 'KLVZA' },
    {},
  ]) {
    assert.deepEqual(attendancePolicy(profile).weights, expected);
  }
  assert.deepEqual(ATTENDANCE_POLICIES[0].weights, { Lecture: '1', Tutorial: '1', Practical: '0.5', Skill: '0.25' });
});

test('calculates both supplied weighted examples without including a missing practical', () => {
  for (const group of ['CSE-2', 'CSE-3', 'CSE-4']) {
    const { courses: [{ stats, absent, missing }] } = calculate(sample, group);
    assert.equal(formatNumber(stats.attended), '37.50');
    assert.equal(formatNumber(stats.conducted), '46.00');
    assert.equal(formatNumber(stats.percentage), '81.52');
    assert.deepEqual(absent, ['Practical']);
    assert.deepEqual(missing, []);
  }
  const { courses: [{ stats }] } = calculate(sample, 'CSE-1');
  assert.equal(formatNumber(stats.attended), '46.50');
  assert.equal(formatNumber(stats.conducted), '56.50');
  assert.equal(formatNumber(stats.percentage), '82.30');
});

test('uses only lecture or practical counts when the Attendance Register has one component', () => {
  const lecture = calculate([row('Lecture', 9, 10)]).courses[0].stats;
  const lab = calculate([row('Practical', 9, 10)]).courses[0].stats;
  assert.equal(formatNumber(lecture.percentage), '90.00');
  assert.equal(formatNumber(lab.percentage), '90.00');
  assert.equal(formatNumber(lab.conducted), '5.00');
  assert.equal(calculate([row('Lecture', 0, 0)]).courses[0].stats.percentage, null);
});

test('uses default weights for unknown departments and keeps incomplete inputs unavailable', () => {
  const lecture = row('L', 10, 12, { tcbr: 3, reported_percentage: '91.70' });
  const fallback = calculate([lecture], 'Unknown').courses[0];
  assert.equal(formatNumber(fallback.stats.percentage), '83.33');
  assert.equal(formatNumber(fallback.parts[0].percentage), '83.33');
  assert.equal(fallback.parts[0].reported_percentage, '91.70');
  const partial = calculate([lecture, row('T', null, 7)]).courses[0];
  assert.equal(partial.stats, null);
  assert.equal(partial.parts[1].validCounts, false);
  const timetable = { ...period, entries: [{ course_code: 'EX100', class_type: 'T' }] };
  const fromSchedule = calculate([lecture], 'CSE-2', '85', timetable).courses[0];
  assert.deepEqual(fromSchedule.missing, ['Tutorial']);
  assert.equal(fromSchedule.stats, null);
  assert.ok(calculate([lecture], 'CSE-2', '85', { ...timetable, semester: 'Even' }).courses[0].stats);
  assert.equal(calculate([lecture, { ...lecture, section: 'different' }]).courses[0].stats, null);
});

test('calculates exact weighted targets separately for all four future component types', () => {
  const group = policyFor('CSE-2');
  const below = calculate(sample).courses[0].stats;
  const above = calculate([row('L', 90, 100)]).courses[0].stats;
  const byType = (stats, key) => Object.values(group.weights).map((weight) => weightedClassTargets(stats, decimal(weight))[key]);
  assert.deepEqual(byType(below, 'needed'), [11n, 43n, 22n, 43n]);
  assert.deepEqual(byType(below, 'misses'), [0n, 0n, 0n, 0n]);
  assert.deepEqual(byType(above, 'misses'), [5n, 23n, 11n, 23n]);
  assert.equal(weightedClassTargets(calculate(sample, 'CSE-2', '100').courses[0].stats, decimal('1')).needed, null);
  assert.equal(weightedClassTargets(calculate([row('L', 85, 100)]).courses[0].stats, decimal('0.25')).misses, 0n);
});

test('projects mixed attended and missed classes using one weighted denominator', () => {
  const current = calculate(sample).courses[0].stats;
  const plan = { Lecture: { attend: '2' }, Tutorial: { miss: '1' }, Practical: { attend: '1' }, Skill: { attend: '1', miss: '2' } };
  const future = simulateWeightedAttendance(current, policyFor('CSE-2'), '85', plan);
  assert.equal(formatNumber(future.attended), '40.25');
  assert.equal(formatNumber(future.conducted), '49.50');
  assert.equal(formatNumber(future.percentage), '81.31');
  assert.equal(future.onTarget, false);
  assert.equal(simulateWeightedAttendance(current, policyFor('CSE-2'), '85', { Skill: { attend: '-2' } }), null);
});

test('attendance projections use the same selected CSE-1 or standard LTPS weights', () => {
  const cse1Policy = policyFor('CSE-1');
  const standardPolicy = policyFor('Unknown department');
  const cse1Current = calculate(sample, 'CSE-1').courses[0].stats;
  const standardCurrent = calculate(sample, 'Unknown department').courses[0].stats;
  const plan = { Tutorial: { attend: '1' } };
  const cse1Projection = simulateWeightedAttendance(cse1Current, cse1Policy, '85', plan);
  const standardProjection = simulateWeightedAttendance(standardCurrent, standardPolicy, '85', plan);

  assert.equal(formatNumber(cse1Projection.percentage), '82.61');
  assert.equal(formatNumber(standardProjection.percentage), '81.62');
});

test('scopes records by both term fields and sums compatible totals for dashboard status', () => {
  const rows = [...sample, ...sample, row('P', 1, 1, { course_code: 'EX200' }),
    row('L', 20, 20, { course_code: 'HIST', academic_year: '2024-2025' }),
    row('L', 20, 20, { course_code: 'HIST', semester: 'Even Sem' })];
  const stats = calculate(rows);
  assert.deepEqual(stats.above.map(({ code }) => code), ['EX200']);
  assert.deepEqual(stats.below.map(({ code }) => code), ['EX100']);
  assert.equal(formatNumber(stats.overall.attended), '38.00');
  assert.equal(formatNumber(stats.overall.conducted), '46.50');
  assert.equal(formatNumber(stats.overall.percentage), '81.72');
  assert.equal(attendanceTone(stats.below[0].stats), 'attendance-near-target');
  const other = summarizeAttendance({ ...period, semester: 'Even Sem', attendance: rows }, '85', policyFor('CSE-2'));
  assert.deepEqual(other.courses.map(({ code }) => code), ['HIST']);
});

test('offers verified future schedule dates and carries both periods without assuming attendance units', () => {
  const timetable = { ...period, calendar: { starts_on: '2025-07-01', ends_on: '2025-07-15', exceptions: ['2025-07-07'] },
    entries: [{ course_code: 'EX100', class_type: 'P', day: 'Monday', start_period: 3, end_period: 4, period_count: 2 }] };
  const date = new Date('2025-07-01T10:00:00+05:30');
  const [slot] = upcomingAttendanceClasses(timetable, period, 'EX100', date);
  assert.equal(slot.date, '2025-07-14');
  assert.equal(slot.period_count, 2);
  assert.equal(slot.component, 'Practical');
  assert.equal(policyFor('CSE-2').timetableUnit, undefined);
  assert.deepEqual(upcomingAttendanceClasses({ ...timetable, calendar: null }, period, 'EX100', date), []);
  assert.deepEqual(upcomingAttendanceClasses(timetable, { ...period, semester: 'Even' }, 'EX100', date), []);
});
