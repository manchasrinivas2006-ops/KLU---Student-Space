import assert from 'node:assert/strict';
import test from 'node:test';
import { api } from '../src/api.mjs';
import { daySchedule, scheduleEntriesForDay } from '../src/timetable.mjs';

const route = { method: 'POST', path: '/api/attendance' };

test('reports ERP failures, HTTP errors, connection failures, and valid JSON null distinctly', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch');
  fetch.mock.mockImplementation(async () => new Response('null'));
  assert.equal(await api(route), null);
  fetch.mock.mockImplementation(async () => Response.json({ detail: 'ERP returned an unrecognized grid.' }, { status: 502 }));
  await assert.rejects(api(route), { status: 502, message: 'ERP returned an unrecognized grid.' });
  fetch.mock.mockImplementation(async () => new Response('', { status: 500 }));
  await assert.rejects(api(route), { status: 500, message: /HTTP 500/ });
  fetch.mock.mockImplementation(async () => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(api(route), /Could not connect to the local backend/);
});

test('uses local countdowns for weekly schedules, honors holidays and stops after the term', () => {
  const monday = { day: 'Monday', start_period: 3, start_time: '09:20', end_time: '10:10' };
  const wednesday = { ...monday, day: 'Wednesday' };
  const timetable = { entries: [monday, wednesday] };
  const mondayMorning = new Date('2026-08-03T09:05:00+05:30');
  const recurring = daySchedule(timetable, mondayMorning);
  assert.equal(recurring.status, 'Next class');
  assert.equal(recurring.minutesUntil, 15);
  timetable.calendar = { starts_on: '2026-08-01', ends_on: '2026-10-30', exceptions: ['2026-08-03'] };
  assert.equal(daySchedule(timetable, mondayMorning).day, 'Wednesday');
  const wednesdayClass = new Date('2026-08-05T09:25:00+05:30');
  assert.equal(daySchedule(timetable, wednesdayClass).status, 'Current class');
  assert.equal(daySchedule(timetable, new Date('2026-11-05T09:25:00+05:30')).ended, true);
});

test('maps regular KLVZA periods without shifting empty early periods', () => {
  const timetable = { entries: [
    { day: 'Monday', course_code: 'CNAD', class_type: 'L', start_period: 3, end_period: 4, period_count: 2 },
    { day: 'Monday', course_code: 'MATH', class_type: 'L', start_period: 10, end_period: 11, period_count: 2 },
    { day: 'Monday', course_code: 'EXTRA', class_type: 'L', start_period: 12, end_period: 12, period_count: 1 },
  ] };
  const monday = scheduleEntriesForDay(timetable, 'Monday', 'KLVZA');
  assert.deepEqual([monday[0].start_time, monday[0].end_time], ['09:20', '11:00']);
  assert.deepEqual([monday[1].start_time, monday[1].end_time], ['15:50', '17:30']);
  assert.equal(monday[2].start_time, undefined);
  assert.equal(monday[2].timing_source, undefined);
  assert.deepEqual([scheduleEntriesForDay(timetable, 'Monday', 'KLH')[0].start_time], [undefined]);
});

test('reports current class, breaks, free time and completed classes from local timing', () => {
  const timetable = { entries: [
    { day: 'Monday', course_code: 'CNAD', class_type: 'L', start_period: 3, end_period: 4, period_count: 2 },
    { day: 'Monday', course_code: 'MATH', class_type: 'L', start_period: 10, end_period: 11, period_count: 2 },
  ] };
  const morningBreak = daySchedule(timetable, new Date('2026-08-03T08:55:00+05:30'), 'KLVZA');
  assert.equal(morningBreak.activeBreak.label, 'Morning break');
  assert.equal(morningBreak.minutesUntil, 25);
  assert.match(morningBreak.summary, /Morning break/);

  const freeTime = daySchedule(timetable, new Date('2026-08-03T11:00:00+05:30'), 'KLVZA');
  assert.equal(freeTime.classesCompleted, 1);
  assert.equal(freeTime.activeBreak.label, 'Short break');
  assert.equal(freeTime.minutesUntil, 290);
  assert.match(freeTime.summary, /Next class in 4 hr 50 min/);

  const current = daySchedule(timetable, new Date('2026-08-03T09:30:00+05:30'), 'KLVZA');
  assert.equal(current.status, 'Current class');
  assert.equal(current.minutesRemaining, 90);
});

test('uses a distinct period-6-after-lunch and shifted afternoon map', () => {
  const timetable = { entries: [
    { day: 'Monday', course_code: 'LAB', class_type: 'P', start_period: 6, end_period: 6, period_count: 1 },
    { day: 'Monday', course_code: 'CNAD', class_type: 'L', start_period: 7, end_period: 7, period_count: 1 },
    { day: 'Monday', course_code: 'MATH', class_type: 'L', start_period: 11, end_period: 11, period_count: 1 },
  ] };
  const monday = scheduleEntriesForDay(timetable, 'Monday', 'KLVZA');
  assert.deepEqual([monday[0].start_time, monday[0].end_time], ['12:50', '13:40']);
  assert.deepEqual([monday[1].start_time, monday[1].end_time], ['13:50', '14:40']);
  assert.deepEqual([monday[2].start_time, monday[2].end_time], ['17:30', '18:20']);
  const lunchClass = daySchedule(timetable, new Date('2026-08-03T13:00:00+05:30'), 'KLVZA');
  assert.equal(lunchClass.status, 'Current class');
  assert.equal(lunchClass.minutesRemaining, 40);
});

test('keeps a continuous period-5/6 class intact and places lunch after it', () => {
  const timetable = { entries: [
    { day: 'Monday', course_code: 'CNAD', class_type: 'L', start_period: 5, end_period: 6, period_count: 2 },
    { day: 'Monday', course_code: 'MATH', class_type: 'L', start_period: 7, end_period: 7, period_count: 1 },
  ] };
  const monday = scheduleEntriesForDay(timetable, 'Monday', 'KLVZA');
  assert.deepEqual([monday[0].start_time, monday[0].end_time], ['11:10', '12:50']);
  assert.deepEqual([monday[1].start_time, monday[1].end_time], ['13:50', '14:40']);
  const lunch = daySchedule(timetable, new Date('2026-08-03T13:10:00+05:30'), 'KLVZA');
  assert.equal(lunch.activeBreak.label, 'Lunch break');
  assert.equal(lunch.minutesUntil, 40);
});

test('shows the next weekly day after the last class and preserves untimed periods', () => {
  const timetable = { entries: [
    { day: 'Monday', course_code: 'CNAD', class_type: 'L', start_period: 3, end_period: 4, period_count: 2 },
    { day: 'Wednesday', course_code: 'MATH', class_type: 'L', start_period: 12, end_period: 12, period_count: 1 },
  ] };
  const finished = daySchedule(timetable, new Date('2026-08-03T11:00:00+05:30'), 'KLVZA');
  assert.equal(finished.status, 'Next scheduled day');
  assert.equal(finished.featured.course_code, 'MATH');
  assert.equal(finished.expected, true);
  assert.match(finished.summary, /finished for today at 11:00 AM/);
  assert.equal(finished.featured.start_time, undefined);

  const noClassesToday = daySchedule(timetable, new Date('2026-08-04T10:00:00+05:30'), 'KLVZA');
  assert.equal(noClassesToday.day, 'Wednesday');
  assert.equal(noClassesToday.status, 'Expected weekly timetable');
  assert.equal(noClassesToday.minutesUntil, null);
});

test('combines equivalent adjacent ERP entries into the continuous period-5/6 pattern', () => {
  const timetable = { entries: [
    { day: 'Monday', course_code: 'CNAD', class_type: 'L', section: 'S1', room: 'A1', start_period: 5, end_period: 5, period_count: 1 },
    { day: 'Monday', course_code: 'CNAD', class_type: 'L', section: 'S1', room: 'A1', start_period: 6, end_period: 6, period_count: 1 },
  ] };
  const monday = scheduleEntriesForDay(timetable, 'Monday', 'KLVZA');
  assert.deepEqual(monday.map(({ start_time, end_time }) => [start_time, end_time]),
    [['11:10', '12:00'], ['12:00', '12:50']]);
});
