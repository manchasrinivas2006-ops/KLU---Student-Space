import { academicPeriodsMatch, componentName } from './attendance-policy.mjs';
import { KLVZA_TIMING_PATTERNS } from './campus-period-patterns.mjs';

export { KLVZA_TIMING_PATTERNS } from './campus-period-patterns.mjs';

export const campusTimeZone = 'Asia/Kolkata';

export function campusDateKey(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: campusTimeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  return ['year', 'month', 'day'].map((type) => parts.find((part) => part.type === type).value).join('-');
}

function isKlvza(campus) {
  return /(?:^|[^A-Z0-9])KLVZA(?:$|[^A-Z0-9])/i.test(String(campus ?? ''));
}

function sameClass(left, right) {
  return left.course_code?.toUpperCase() === right.course_code?.toUpperCase()
    && left.class_type?.toUpperCase() === right.class_type?.toUpperCase()
    && (left.section ?? '') === (right.section ?? '')
    && (left.room ?? '') === (right.room ?? '');
}

function hasContinuousPeriods5And6(entries) {
  if (entries.some((entry) => entry.start_period <= 5 && entry.end_period >= 6)) return true;
  const period5 = entries.filter((entry) => entry.start_period === 5 && entry.end_period === 5);
  const period6 = entries.filter((entry) => entry.start_period === 6 && entry.end_period === 6);
  return period5.some((left) => period6.some((right) => sameClass(left, right)));
}

function timingPattern(entries, campus) {
  if (!isKlvza(campus)) return null;
  const includesPeriod6 = entries.some((entry) => entry.start_period <= 6 && entry.end_period >= 6);
  if (!includesPeriod6) return KLVZA_TIMING_PATTERNS.period6Lunch;
  if (hasContinuousPeriods5And6(entries)) return KLVZA_TIMING_PATTERNS.continuousPeriods5And6;
  return KLVZA_TIMING_PATTERNS.period6AfterLunch;
}

function clockMinutes(value) {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value ?? '')) return null;
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function addClockMinutes(value, amount) {
  const total = clockMinutes(value) + amount;
  return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function configuredEntryTimes(entry, pattern) {
  if (entry.start_time || entry.end_time || !pattern) return entry;
  const firstSlot = pattern.periods[entry.start_period];
  const lastSlot = pattern.periods[entry.end_period];
  if (!firstSlot || !lastSlot) return entry;
  for (let period = entry.start_period; period <= entry.end_period; period += 1) {
    if (!pattern.periods[period]) return entry;
  }
  const start = firstSlot[0];
  let end = lastSlot[1];
  const duration = clockMinutes(end) - clockMinutes(start);
  const classDuration = (entry.end_period - entry.start_period + 1) * 50;
  const includesLunch = pattern.breaks.some((item) => item.label === 'Lunch break'
    && clockMinutes(item.start) >= clockMinutes(start) && clockMinutes(item.end) <= clockMinutes(end));
  if (duration > classDuration && !includesLunch) end = addClockMinutes(start, classDuration);
  return { ...entry, start_time: start, end_time: end, timing_source: 'campus-config' };
}

export function scheduleEntriesForDay(timetable, day, campus) {
  const entries = (timetable?.entries ?? []).filter((entry) => entry.day === day);
  const pattern = timingPattern(entries, campus);
  return entries.map((entry) => configuredEntryTimes(entry, pattern))
    .sort((left, right) => left.start_period - right.start_period);
}

function timestamp(dateKey, time) {
  return clockMinutes(time) === null ? null : new Date(`${dateKey}T${time}:00+05:30`).getTime();
}

function clockLabel(time) {
  const [hour, minute] = time.split(':').map(Number);
  const suffix = hour < 12 ? 'AM' : 'PM';
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${suffix}`;
}

function durationLabel(minutes) {
  const safeMinutes = Math.max(0, minutes);
  const days = Math.floor(safeMinutes / 1440);
  const dayRemainder = safeMinutes % 1440;
  const dayHours = Math.floor(dayRemainder / 60);
  const dayMinutes = dayRemainder % 60;
  if (days) return `${days} day${days === 1 ? '' : 's'}${dayHours ? ` ${dayHours} hr` : ''}${dayMinutes ? ` ${dayMinutes} min` : ''}`;
  const hours = Math.floor(safeMinutes / 60);
  const remainder = safeMinutes % 60;
  return hours ? `${hours} hr${remainder ? ` ${remainder} min` : ''}` : `${remainder} min`;
}

function dayName(date) {
  return new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: campusTimeZone }).format(date);
}

function dateForKey(key) {
  return new Date(`${key}T12:00:00+05:30`);
}

function dateSchedule(timetable, date, now, campus) {
  const dateKey = campusDateKey(date);
  const day = dayName(date);
  const rawEntries = (timetable?.entries ?? []).filter((entry) => entry.day === day);
  if (!rawEntries.length) return null;
  const classes = scheduleEntriesForDay(timetable, day, campus);
  const pattern = timingPattern(rawEntries, campus);
  const hasCalendar = !!timetable?.calendar;
  const startsAt = (entry) => timestamp(dateKey, entry.start_time);
  const endsAt = (entry) => timestamp(dateKey, entry.end_time);
  const current = classes.find((entry) => startsAt(entry) !== null && endsAt(entry) !== null
    && startsAt(entry) <= now.getTime() && now.getTime() < endsAt(entry));
  const next = classes.find((entry) => startsAt(entry) !== null && startsAt(entry) > now.getTime());
  const completedClasses = classes.filter((entry) => endsAt(entry) !== null && endsAt(entry) <= now.getTime());
  const unknown = classes.find((entry) => startsAt(entry) === null || endsAt(entry) === null);
  const finished = !current && !next && !unknown && classes.length > 0;
  const today = dateKey === campusDateKey(now);
  const nowTime = new Intl.DateTimeFormat('en-GB', {
    timeZone: campusTimeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(now);
  const nowMinutes = clockMinutes(nowTime);
  const activeBreak = (today && pattern?.breaks.find((item) => nowMinutes >= clockMinutes(item.start)
    && nowMinutes < clockMinutes(item.end))) ?? null;
  const featured = current || next || unknown || (finished ? null : classes[0]);
  const minutesUntil = !current && next && (dateKey === campusDateKey(now) || hasCalendar)
    ? Math.max(0, Math.ceil((startsAt(next) - now.getTime()) / 60000)) : null;
  const minutesRemaining = current
    ? Math.max(0, Math.ceil((endsAt(current) - now.getTime()) / 60000)) : null;
  let summary = '';
  if (current) summary = `Ends in ${durationLabel(minutesRemaining)}`;
  else if (next && !today && !hasCalendar) summary = 'Expected according to the weekly timetable';
  else if (next && !today) summary = `Next scheduled class in ${durationLabel(minutesUntil)}`;
  else if (next && activeBreak) summary = `${activeBreak.label} · Next class in ${durationLabel(minutesUntil)}`;
  else if (next && minutesUntil > 0) summary = `Free time · Next class in ${durationLabel(minutesUntil)}`;
  else if (finished) summary = `Classes finished for today at ${clockLabel(classes
    .map((entry) => entry.end_time).sort().at(-1))}`;
  else if (unknown) summary = 'Expected according to the weekly timetable · timing not configured';
  const ends = timetable?.calendar?.ends_on;
  const allowedByCalendar = !hasCalendar || (dateKey >= timetable.calendar.starts_on && dateKey <= ends
    && !timetable.calendar.exceptions?.includes(dateKey));
  return {
    day, date, dateKey, classes, today, calendarVerified: hasCalendar,
    expected: !hasCalendar && !today, featured, featuredDate: date,
    status: current ? 'Current class' : next ? 'Next class'
      : finished ? 'Classes finished today' : unknown ? 'Weekly timetable'
        : hasCalendar ? 'Next scheduled day' : 'Expected weekly timetable',
    summary, current, next, activeBreak, minutesUntil, minutesRemaining,
    classesCompleted: completedClasses.length, classesFinished: finished, finished,
    timingConfigured: classes.some(({ timing_source }) => timing_source === 'campus-config'),
    allowedByCalendar,
  };
}

export function daySchedule(timetable, now, campus) {
  const todayKey = campusDateKey(now);
  const todayDate = dateForKey(todayKey);
  const calendar = timetable?.calendar;
  let todaySchedule = null;
  for (let offset = 0; offset <= 7; offset += 1) {
    const date = dateForKey(todayKey);
    date.setUTCDate(date.getUTCDate() + offset);
    const dateKey = campusDateKey(date);
    if (calendar && (dateKey < calendar.starts_on || dateKey > calendar.ends_on
      || calendar.exceptions?.includes(dateKey))) continue;
    const schedule = dateSchedule(timetable, date, now, campus);
    if (!schedule) continue;
    if (offset === 0) {
      if (schedule.finished) {
        todaySchedule = schedule;
        continue;
      }
      return schedule;
    }
    if (todaySchedule?.finished) {
      const futureClass = schedule.classes.find((entry) => entry.start_time && entry.end_time) ?? schedule.featured;
      return {
        ...todaySchedule,
        featured: futureClass,
        featuredDate: schedule.date,
        nextScheduledDay: schedule.day,
        expected: !calendar,
        status: 'Next scheduled day',
        summary: `${todaySchedule.summary} · Next ${!calendar ? 'expected ' : ''}${schedule.day}`,
      };
    }
    return { ...schedule, status: calendar ? schedule.status : 'Expected weekly timetable' };
  }
  if (todaySchedule?.finished) return todaySchedule;
  return {
    classes: [], date: todayDate, day: dayName(todayDate), calendarVerified: !!calendar,
    ended: !!calendar && todayKey > calendar.ends_on, timingConfigured: false,
  };
}

export function upcomingAttendanceClasses(timetable, period, courseCode, now = new Date()) {
  if (!timetable?.calendar || !academicPeriodsMatch(timetable, period)) return [];
  const { starts_on: start, ends_on: end, exceptions = [] } = timetable.calendar;
  const today = campusDateKey(now);
  const date = new Date(`${today < start ? start : today}T12:00:00Z`);
  const weekday = new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: campusTimeZone });
  const entries = timetable.entries.filter((entry) => entry.course_code.toUpperCase() === courseCode.toUpperCase()
    && componentName(entry.class_type)).sort((a, b) => a.start_period - b.start_period);
  if (!entries.length) return [];
  const upcoming = [];
  for (let key = campusDateKey(date); key <= end && upcoming.length < 12; key = campusDateKey(date)) {
    if (!exceptions.includes(key)) {
      for (const entry of entries) {
        if (entry.day !== weekday.format(date)) continue;
        if (key === today && (!entry.start_time || new Date(`${key}T${entry.start_time}:00+05:30`) <= now)) continue;
        upcoming.push({ ...entry, date: key, component: componentName(entry.class_type),
          id: JSON.stringify([key, entry.class_type, entry.start_period, entry.end_period, entry.section, entry.room]) });
      }
    }
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return upcoming.slice(0, 12);
}
