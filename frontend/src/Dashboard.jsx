import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, BookOpen, CalendarDays, ChartNoAxesColumnIncreasing, Clock3, LogOut, Moon, Search, Settings2, Sun, UserRound } from 'lucide-react';
import { Attendance, policyLabel } from './Attendance.jsx';
import { Internals } from './Internals.jsx';
import { assessmentRows, attendanceTone, formatInternalTotal, formatNumber, summarizeAttendance, summarizeInternals } from './calculations.mjs';
import { attendancePolicy, DEFAULT_ATTENDANCE_TARGET } from './attendance-policy.mjs';
import { campusDateKey, campusTimeZone, daySchedule, scheduleEntriesForDay } from './timetable.mjs';
import './dashboard.css';

const navigation = [
  ['today', 'Today', Clock3], ['weekly', 'Weekly timetable', CalendarDays], ['internals', 'Internals', BookOpen],
  ['attendance', 'Attendance', ChartNoAxesColumnIncreasing], ['profile', 'Profile', UserRound], ['settings', 'Settings', Settings2],
];

function Metric({ label, value, detail, tone = '' }) {
  return <article className={`dashboard-metric ${tone}`}><span>{label}</span><strong>{value}</strong><small>{detail}</small></article>;
}

function dateLabel(date, options) {
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone: campusTimeZone }).format(date);
}

function PageIcon({ icon: Icon }) {
  return <Icon className="nav-icon" aria-hidden="true" size={18} strokeWidth={1.8} />;
}

const classTypeLabels = { L: 'Lecture', T: 'Tutorial', P: 'Practical', S: 'Skill' };
const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function periodRange(entry) {
  return entry.start_period === entry.end_period
    ? `Period ${entry.start_period}` : `Periods ${entry.start_period}–${entry.end_period}`;
}

function classTime(entry) {
  if (!entry.start_time || !entry.end_time) return null;
  const clock = (time) => dateLabel(new Date(`2000-01-01T${time}:00+05:30`), {
    hour: 'numeric', minute: '2-digit', hour12: true,
  });
  return `${clock(entry.start_time)}–${clock(entry.end_time)}`;
}

function countdownLabel(minutes) {
  if (minutes == null) return null;
  const days = Math.floor(minutes / 1440);
  const remainder = minutes % 1440;
  const hours = Math.floor(remainder / 60);
  const rest = remainder % 60;
  if (days) return `${days} day${days === 1 ? '' : 's'}${hours ? ` ${hours} hr` : ''}${rest ? ` ${rest} min` : ''}`;
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
}

function classKey(entry) {
  return [entry.day, entry.start_period, entry.course_code, entry.class_type, entry.section, entry.room].join('|');
}

function courseAbbreviation(entry) {
  const label = entry.course_name?.match(/\(([A-Z][A-Z0-9]{1,9})\)\s*$/)?.[1];
  if (label) return label;
  const words = entry.course_name?.match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.length >= 2 ? words.filter((word) => word.length > 2).map((word) => word[0].toUpperCase()).join('')
    || entry.course_code : entry.course_code;
}

function TimetableClassCard({ entry }) {
  return <article className="schedule-class-card" style={{ '--subject-accent': subjectAccent(entry.course_code) }}>
    <span className="timeline-time">{classTime(entry) || periodRange(entry)}</span>
    <span className="timeline-marker" aria-hidden="true" />
    <span className="timeline-copy">
      <strong>{courseAbbreviation(entry)} <small>{classTypeLabels[entry.class_type] || entry.class_type}</small></strong>
      <span>{entry.course_name || entry.course_code}</span>
      <small>{[entry.room, entry.section && `Section ${entry.section}`].filter(Boolean).join(' · ') || 'Room unavailable'}</small>
    </span>
  </article>;
}

function subjectAccent(code) {
  const palette = ['#7dd3c7', '#b6a4ff', '#f0b37e', '#86b9f4', '#e7a3c8', '#c4ce83'];
  let hash = 0;
  for (const char of code || '') hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return palette[hash % palette.length];
}

function ModuleMessage({ status, label, onRetry }) {
  if (status?.state === 'loading') return <p className="module-message" role="status">
    {label === 'marks' ? 'Fetching marks...' : `Loading ${label}…`}
  </p>;
  if (status?.state === 'error') return <div className="module-message module-error" role="alert">
    <span>{status.error}</span><button className="secondary" type="button" onClick={onRetry}>Retry {label}</button>
  </div>;
  return null;
}

function Today({ data, target, attendance, openTab, term, refreshDate, timetable, profile, moduleStatus, onRetryModule, imported = false }) {
  const internalsReady = !!data?.courses.length || moduleStatus.internals.state === 'ready';
  const attendanceReady = Array.isArray(data?.attendance);
  const summaries = data?.courses.map((course) => {
    const rows = assessmentRows(course);
    return { course, total: summarizeInternals(rows, course.plan), autoCalculated: rows.filter(({ autoCalculated }) => autoCalculated).length };
  }) ?? [];
  const finalized = summaries.reduce((count, item) => count + item.total.postedCount, 0);
  const autoCalculated = summaries.reduce((count, item) => count + item.autoCalculated, 0);
  const pending = summaries.reduce((count, item) => count + item.total.pendingCount, 0);
  const { comparable, below, overall } = attendance;
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const interval = setInterval(() => setToday(new Date()), 15000);
    return () => clearInterval(interval);
  }, []);
  const hour = Number(dateLabel(today, { hour: '2-digit', hourCycle: 'h23' }));
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const schedule = daySchedule(timetable, today, profile?.campus);
  const featured = schedule.featured;
  const headingDate = schedule.calendarVerified
    ? dateLabel(schedule.date, { weekday: 'long', month: 'short', day: 'numeric' }) : schedule.day;
  const countdown = schedule.current ? `Ends in ${countdownLabel(schedule.minutesRemaining)}`
    : schedule.minutesUntil == null ? null : `Starts in ${countdownLabel(schedule.minutesUntil)}`;
  const featuredDate = schedule.featuredDate && campusDateKey(schedule.featuredDate) !== campusDateKey(today)
    ? dateLabel(schedule.featuredDate, { weekday: 'short', month: 'short', day: 'numeric' }) : null;
  const firstName = data?.student_name?.trim().split(/\s+/)[0];
  const overallProgress = overall?.percentage == null ? null : Math.max(0, Math.min(100, Number(overall.percentage)));
  return <div className="today-page">
    <div className="welcome-row">
      <div><p className="eyebrow">{dateLabel(today, { weekday: 'long', month: 'long', day: 'numeric' })}</p>
        <h2>{firstName ? `Hey, ${firstName}!` : `${greeting}.`}</h2>
        <p className="subtle">Here’s what’s happening in your student life.</p></div>
      <div className="welcome-meta"><span className="term-chip">{term || 'Academic period not selected'}</span>
        <span className="live-pill"><span /> {imported ? 'Imported records' : 'ERP connected'}</span></div>
    </div>

    <div className="today-grid">
      <section className="hero-card bento-upcoming" aria-label="Next scheduled class">
        <div className="hero-copy">
          <span className="hero-kicker"><span className="hero-kicker-dot" />{featured ? schedule.status : 'YOUR NEXT CLASS'}</span>
          <h3>{featured ? courseAbbreviation(featured)
            : moduleStatus.timetable.state === 'loading' ? 'Finding your classes…'
              : moduleStatus.timetable.state === 'error' ? 'Schedule unavailable'
                : schedule.ended ? 'Teaching period ended'
                  : schedule.finished ? 'Classes finished today' : 'No classes listed'}</h3>
          {featured && <p className="hero-course-name">{featured.course_name || featured.course_code}</p>}
          {featured && <p className="hero-course-meta">{[classTypeLabels[featured.class_type] || featured.class_type,
            featured.room, featured.section && `Section ${featured.section}`, periodRange(featured),
            classTime(featured), featuredDate, countdown, schedule.expected && 'Expected · weekly timetable']
            .filter(Boolean).join(' · ')}</p>}
          {schedule.summary && <p className="hero-course-meta" role="status">{schedule.summary}</p>}
          {!featured && <p className="hero-course-meta">{moduleStatus.timetable.state === 'error'
            ? moduleStatus.timetable.error : moduleStatus.timetable.state === 'loading'
              ? 'Loading your verified weekly timetable.' : 'Your verified weekly timetable will appear here.'}</p>}
          <button className="hero-link" type="button" onClick={() => openTab('weekly')}>Open timetable <ArrowUpRight aria-hidden="true" size={15} /></button>
        </div>
        <span className="upcoming-shape" aria-hidden="true" />
      </section>

      <section className="bento-attendance" aria-label="Attendance overview">
        <div className="bento-card-heading"><span className="module-kicker">STAY ON TRACK</span>
          <button className="text-button" type="button" onClick={() => openTab('attendance')}>Details <span aria-hidden="true">↗</span></button></div>
        <div className="attendance-overview">
          <div className="attendance-ring" style={overallProgress == null ? undefined : { '--attendance-progress': `${overallProgress}%` }}>
            <span>{overall?.percentage == null ? '—' : `${formatNumber(overall.percentage)}%`}</span>
          </div>
          <div><h3>Weighted attendance</h3>
            <p>{attendanceReady && overall?.ratio ? `${comparable} of ${attendance.courses.length} courses included` :
              moduleStatus.attendance.state === 'loading' ? 'Attendance loading' : 'Verified estimate unavailable'}</p>
            <span className="target-tag">{target}% target</span>
          </div>
        </div>
        <div className="attendance-foot">
          <span>{attendanceReady && overall?.ratio ? `${below.length} course${below.length === 1 ? '' : 's'} below target` : 'Based on available weighted records'}</span>
          {attendanceReady && overall?.ratio && below.length > 0 && <span className="warning-dot" aria-label="Attendance below target">!</span>}
        </div>
      </section>

      <section className="today-schedule bento-timeline">
        <div className="bento-section-heading"><div><span className="module-kicker">YOUR DAY</span>
          <h3>{headingDate ? `${headingDate} schedule` : 'Daily schedule'}</h3></div>
          <div className="heading-end">{featured && <span className="subtle">{schedule.classes.length} classes</span>}
            <button className="text-button" type="button" onClick={() => openTab('weekly')}>Week <span aria-hidden="true">↗</span></button></div></div>
        <ModuleMessage status={moduleStatus.timetable} label="timetable" onRetry={() => onRetryModule('timetable')} />
        {schedule.classes.length ? <div className={`schedule-class-list ${schedule.classesFinished ? 'day-finished' : ''}`}>{schedule.classes.map((entry) =>
          <div className={featured && classKey(featured) === classKey(entry) ? 'timeline-featured' : ''}
            key={classKey(entry)}><TimetableClassCard entry={entry} /></div>)}</div>
          : moduleStatus.timetable.state === 'ready' && <p className="empty-copy">{timetable?.entries.length
            ? 'See the weekly timetable for this academic period.' : 'The ERP returned no timetable entries for this period.'}</p>}
        {schedule.classes.length > 0 && <p className="timeline-note">
          {schedule.classesCompleted} completed · {schedule.timingConfigured ? 'KLVZA campus times are user-configured' : 'Times shown only where available'}
          {!schedule.calendarVerified && ' · Expected from the weekly timetable; teaching dates are unavailable'}
        </p>}
      </section>

      <section className="bento-statistics">
        <div className="bento-section-heading"><div><span className="module-kicker">ACADEMIC SNAPSHOT</span><h3>At a glance</h3></div>
          {refreshDate && <span className="subtle refresh-caption">Updated {refreshDate}</span>}</div>
        <div className="dashboard-stats">
          <Metric label="Registered courses" value={internalsReady ? data.courses.length : '—'}
            detail={internalsReady ? (data.course_list_verified ? 'Verified this term' : imported ? 'Imported records' : 'Returned by ERP') : 'Course records loading'} />
          <Metric label="Finalized" value={internalsReady ? finalized : '—'} detail={imported ? "Imported assessments" : "Official assessments"} />
          <Metric label="Provisional" value={internalsReady ? autoCalculated : '—'} detail="Calculated, not final" tone="amber" />
          <Metric label="Pending" value={internalsReady ? pending : '—'} detail="Awaiting marks" />
          <Metric label="Below target" value={attendanceReady && overall?.ratio ? below.length : '—'}
            detail={attendanceReady ? (overall?.ratio ? `${target}% attendance goal` : 'Weighted data unavailable')
              : 'Attendance unavailable'} tone={below.length ? 'red' : ''} />
        </div>
      </section>

      <section className="dashboard-panel bento-internals">
        <div className="panel-heading"><div><span className="module-kicker">COURSE PERFORMANCE</span><h3>Internals</h3></div>
          <button className="text-button" type="button" onClick={() => openTab('internals')}>All courses <span aria-hidden="true">↗</span></button></div>
        <ModuleMessage status={moduleStatus.internals} label="marks" onRetry={() => onRetryModule('internals')} />
        {!internalsReady ? moduleStatus.internals.state === 'idle'
          ? <p className="empty-copy">Load an academic period to see internal marks.</p> : null
          : summaries.length ? <ul className="overview-list">{summaries.slice(0, 4).map(({ course, total }) =>
            <li key={course.code}><span><strong>{course.code}</strong><small>{course.name || course.code}</small></span>
              <span className="overview-value">{total.obtained !== null ? formatInternalTotal(total)
                : total.provisionalCount ? 'Provisional'
                  : total.postedCount ? 'Marks uploaded' : 'Not available'}
                <small>{total.provisionalCount ? `${total.provisionalCount} provisional · ${total.postedCount} finalized`
                  : total.postedCount ? (imported ? 'Imported marks' : 'Official marks') : 'No verified marks'}</small></span></li>)}</ul>
            : <p className="empty-copy">No courses returned for this period.</p>}
      </section>

      <section className="dashboard-panel bento-alerts">
        <div className="panel-heading"><div><span className="module-kicker">ATTENDANCE CHECK</span><h3>{below.length ? 'Keep an eye on these' : 'Looking steady'}</h3></div>
          <button className="text-button" type="button" onClick={() => openTab('attendance')}>Plan <span aria-hidden="true">↗</span></button></div>
        <ModuleMessage status={moduleStatus.attendance} label="attendance" onRetry={() => onRetryModule('attendance')} />
        {!attendanceReady ? moduleStatus.attendance.state === 'idle'
          ? <p className="empty-copy">Load an academic period to see attendance.</p> : null
          : below.length ? <ul className="overview-list warning-list">{below.slice(0, 4).map((course) =>
            <li key={course.code}><span><strong>{course.code}</strong><small>{course.name || course.code}</small></span>
              <strong className={attendanceTone(course.stats)}>{formatNumber(course.stats.percentage)}%</strong></li>)}</ul>
            : <p className="empty-copy">{overall?.ratio ? 'All subjects with weighted estimates meet your target.' : 'Weighted attendance is unavailable for this period.'}</p>}
      </section>
      <details className="schedule-note bento-data-note"><summary>{schedule.timingConfigured
        ? 'User-configured KLVZA class times' : timetable?.timings_verified ? 'Class times verified' : 'Timetable data notes'}</summary>
        <p>{moduleStatus.timetable.error || timetable?.warnings?.[0]
          || (timetable ? 'The ERP timetable is shown by period number; no time-based class status is assumed.'
            : 'Timetable data loads separately. Class times are never guessed.')}</p></details>
    </div>
    {!!data?.warnings?.length && <details className="academic-disclosure"><summary>Data availability</summary><ul>{data.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul></details>}
  </div>;
}

function Timetable({ timetable, status, onRefresh, campus }) {
  const [view, setView] = useState('cards');
  const [selectedDate, setSelectedDate] = useState('');
  const today = new Date();
  const todayKey = campusDateKey(today);
  const kolkataToday = new Date(`${todayKey}T12:00:00Z`);
  const monday = new Date(kolkataToday);
  monday.setUTCDate(kolkataToday.getUTCDate() - ((kolkataToday.getUTCDay() + 6) % 7));
  const weekDays = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(monday);
    date.setUTCDate(monday.getUTCDate() + index);
    return date;
  });
  const activeDate = weekDays.some((date) => date.toISOString().slice(0, 10) === selectedDate) ? selectedDate : todayKey;
  const activeDay = weekDays.find((date) => date.toISOString().slice(0, 10) === activeDate);
  const activeDayName = activeDay ? dateLabel(activeDay, { weekday: 'long' }) : '';
  const entries = timetable?.entries ?? [];
  const dailyEntries = scheduleEntriesForDay(timetable, activeDayName, campus);
  const weekEntries = weekdays.flatMap((day) => scheduleEntriesForDay(timetable, day, campus));
  const timingConfigured = weekEntries.some(({ timing_source }) => timing_source === 'campus-config');
  const periods = timetable?.periods?.length ? timetable.periods
    : Array.from({ length: Math.max(0, ...entries.map(({ end_period: end }) => end)) }, (_, index) => index + 1);
  return <section className="timetable-page">
    <div className="timetable-toolbar"><div className="week-range">{dateLabel(weekDays[0], { month: 'short', day: 'numeric' })} — {dateLabel(weekDays[6], { month: 'short', day: 'numeric', year: 'numeric' })}</div>
      <div className="timetable-actions"><div className="segmented-control" role="group" aria-label="Timetable view">
        <button type="button" aria-pressed={view === 'cards'} onClick={() => setView('cards')}>Day view</button>
        <button type="button" aria-pressed={view === 'week'} onClick={() => setView('week')}>Week view</button></div>
        <button className="secondary" type="button" onClick={onRefresh} disabled={status.state === 'loading'}>Refresh timetable</button></div></div>
    <div className="day-selector" aria-label="Days this week">{weekDays.map((date) => {
      const key = date.toISOString().slice(0, 10);
      const current = key === todayKey;
      return <button className={`day-chip ${current ? 'is-today' : ''} ${activeDate === key ? 'is-selected' : ''}`}
        key={key} type="button" onClick={() => setSelectedDate(key)} aria-pressed={activeDate === key}
        aria-label={`${dateLabel(date, { weekday: 'long', month: 'long', day: 'numeric' })}${current ? ', today' : ''}`}>
        <span>{dateLabel(date, { weekday: 'short' })}</span><strong>{dateLabel(date, { day: 'numeric' })}</strong></button>;
    })}</div>
    <ModuleMessage status={status} label="timetable" onRetry={onRefresh} />
    {status.state === 'ready' && entries.length > 0 && <p className="muted">
      {timetable?.timings_verified ? 'Class times verified by the ERP configuration.'
        : timingConfigured ? 'KLVZA class times use the user-configured campus schedule.'
          : 'Unconfirmed classes remain listed by period number.'}
      {!timetable?.calendar && ' Future sessions are expected from the weekly timetable.'}
    </p>}
    {status.state === 'loading' && <div className="schedule-skeleton" aria-hidden="true"><i /><i /><i /></div>}
    {status.state === 'ready' && !entries.length && <p className="schedule-empty">The ERP timetable contains no class entries for this period.</p>}
    {status.state === 'ready' && entries.length > 0 && view === 'cards' && (dailyEntries.length
      ? <div className="schedule-class-list">{dailyEntries.map((entry) =>
        <TimetableClassCard key={classKey(entry)} entry={entry} />)}</div>
      : <p className="schedule-empty">No scheduled classes for {activeDayName}.</p>)}
    {status.state === 'ready' && entries.length > 0 && view === 'week' && <div className="week-grid-scroll">
      <div className="week-grid" role="region" aria-label="Weekly timetable by period" style={{ '--week-periods': periods.length }}>
        <span className="week-grid-corner" style={{ gridColumn: 1, gridRow: 1 }}>Period</span>
        {weekdays.map((day, index) => <strong className="week-grid-day" key={day}
          style={{ gridColumn: index + 2, gridRow: 1 }}>{day.slice(0, 3)}</strong>)}
        {periods.map((period, index) => <span className="week-grid-period" key={period}
          style={{ gridColumn: 1, gridRow: index + 2 }}>{period}</span>)}
        {weekEntries.map((entry) => <article key={classKey(entry)}
          className="week-grid-class" style={{ gridColumn: weekdays.indexOf(entry.day) + 2,
            gridRow: `${periods.indexOf(entry.start_period) + 2} / ${periods.indexOf(entry.end_period) + 3}`, '--subject-accent': subjectAccent(entry.course_code) }}>
          <strong>{entry.course_code}</strong><span>{[classTime(entry) || periodRange(entry), entry.room,
            entry.section && `Section ${entry.section}`].filter(Boolean).join(' · ')}</span>
        </article>)}
      </div>
    </div>}
    {status.state === 'ready' && timetable?.warnings?.map((warning) => <p className="muted" key={warning}>{warning}</p>)}
    {!timetable && status.state === 'idle' && <div className={`schedule-empty ${view === 'week' ? 'week-empty' : ''}`}>
      <span className="empty-calendar" aria-hidden="true"><CalendarDays size={21} strokeWidth={1.7} /></span>
      <h3>{view === 'week' ? 'Weekly schedule isn’t available' : `Schedule for ${dateLabel(activeDay, { weekday: 'long', month: 'long', day: 'numeric' })}`}</h3>
      <p>{status.state === 'idle' ? 'Load an academic period to request the authenticated student timetable.'
        : 'The app displays verified timetable periods without inventing class times.'}</p>
    </div>}
  </section>;
}

function Profile({ data, profile, policy, profileStatus, onRetryProfile, term, refreshDate, onLogout, imported = false }) {
  const fields = [
    ['Student name', data?.student_name || 'Unavailable from ERP'],
    ['Current department', profile?.department || 'Unavailable from ERP'],
    ['Campus', profile?.campus || 'Unavailable from ERP'],
    ['Regulation', profile?.regulation || 'Unavailable from ERP'],
    ['Attendance policy', policyLabel(policy, profile)],
    ['Academic year', data?.academic_year || 'Not selected'],
    ['Semester', data?.semester || 'Not selected'],
    ['Registered courses', data ? `${data.courses.length}${data.course_list_verified ? ' · verified' : imported ? ' · imported' : ' · ERP results'}` : 'Load a term to view'],
    [imported ? 'Snapshot date' : 'Last refreshed', refreshDate ? `${refreshDate} IST` : 'Not refreshed'],
  ];
  return <section className="profile-card"><div className="profile-avatar" aria-hidden="true">{data?.student_name?.[0]?.toUpperCase() || 'K'}</div>
    <p className="eyebrow">YOUR ACCOUNT</p><h2>{data?.student_name || 'Student profile'}</h2><p className="subtle">{term || 'Your information from the authenticated ERP session.'}</p>
    <ModuleMessage status={profileStatus} label="academic profile" onRetry={onRetryProfile} />
    <dl>{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <button className="secondary profile-logout" type="button" onClick={onLogout}><LogOut aria-hidden="true" size={15} /> {imported ? 'Clear imported records' : 'Sign out of ERP'}</button>
  </section>;
}

function Settings({ light, setLight, target, setTarget, imported = false }) {
  return <section className="settings-card"><div className="page-intro"><p className="eyebrow">MAKE IT YOURS</p><h2>Settings</h2><p className="subtle">A few small things to make this space feel right.</p></div>
    <div className="setting-row"><div><strong>Appearance</strong><p>Choose the look that works for you.</p></div>
      <button className="secondary" type="button" onClick={() => setLight(!light)}>{light ? 'Switch to dark' : 'Switch to light'}</button></div>
    <div className="setting-row"><div><strong>Attendance goal</strong><p>Used for course alerts and attendance planning.</p></div>
      <label className="setting-target">Target <span><input aria-label="Attendance target percentage" type="number" min="0.01" max="100" step="any" value={target} onChange={(event) => setTarget(event.target.value)} />%</span></label></div>
    <p className="settings-footnote">{imported ? 'Imported records stay in this tab and are cleared on refresh or clearing records.' : 'Timetable access depends on the connected, approved ERP provider. Academic records remain in this session and are cleared when you sign out.'}</p>
  </section>;
}

function CommandPalette({ open, onClose, onNavigate, courses }) {
  const [query, setQuery] = useState('');
  useEffect(() => { if (open) setQuery(''); }, [open]);
  if (!open) return null;
  const pages = navigation.filter(([id, label]) => `${label} ${id}`.toLowerCase().includes(query.toLowerCase()));
  const matchingCourses = (courses ?? []).filter((course) => `${course.code} ${course.name ?? ''}`.toLowerCase().includes(query.toLowerCase())).slice(0, 5);
  return <div className="command-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="command-palette" role="dialog" aria-modal="true" aria-label="Search courses and pages">
      <label className="command-search"><span aria-hidden="true">⌕</span><input autoFocus placeholder="Search pages and courses…" value={query} onChange={(event) => setQuery(event.target.value)} />
        <kbd>ESC</kbd></label>
      <div className="command-results">
        {pages.length > 0 && <><p className="eyebrow">PAGES</p>{pages.map(([id, label, Icon]) =>
          <button type="button" key={id} onClick={() => { onNavigate(id); onClose(); }}><PageIcon icon={Icon} />{label}<span>↵</span></button>)}</>}
        {matchingCourses.length > 0 && <><p className="eyebrow">COURSES</p>{matchingCourses.map((course) =>
          <button type="button" key={course.code} onClick={() => { onNavigate('internals'); onClose(); }}>
            <span className="command-course-code">{course.code}</span>{course.name || course.code}<span>↵</span></button>)}</>}
        {!pages.length && !matchingCourses.length && <p className="empty-copy">No matching pages or courses.</p>}
      </div>
    </section>
  </div>;
}

export function Dashboard({
  data, filters, busy, error, onFetch, onYear, onSemester, onReloadFilters, onLogout, refreshedAt,
  timetable, moduleStatus, onRetryModule, profile, profileStatus, onRetryProfile, imported = false, onExport,
}) {
  const readPreference = (key, fallback) => {
    try {
      const value = localStorage.getItem(`klu-st:${key}`);
      return value === null ? fallback : value;
    } catch {
      return fallback;
    }
  };
  const [tab, setTab] = useState(() => readPreference('page', 'today'));
  const [light, setLight] = useState(() => readPreference('theme', 'dark') === 'light');
  const [target, setTarget] = useState(() => readPreference('attendance-target', String(DEFAULT_ATTENDANCE_TARGET)));
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => readPreference('sidebar', 'expanded') === 'collapsed');
  const [paletteOpen, setPaletteOpen] = useState(false);
  useEffect(() => {
    try { localStorage.setItem('klu-st:theme', light ? 'light' : 'dark'); } catch {}
  }, [light]);
  useEffect(() => {
    try { localStorage.setItem('klu-st:page', tab); } catch {}
  }, [tab]);
  useEffect(() => {
    try { localStorage.setItem('klu-st:attendance-target', String(target)); } catch {}
  }, [target]);
  useEffect(() => {
    try { localStorage.setItem('klu-st:sidebar', sidebarCollapsed ? 'collapsed' : 'expanded'); } catch {}
  }, [sidebarCollapsed]);
  const yearLabel = filters.academic_years.find((year) => year.value === filters.academic_year)?.label;
  const semesterLabel = filters.semesters.find((semester) => semester.value === filters.semester)?.label;
  const term = [yearLabel, semesterLabel].filter(Boolean).join(' · ');
  const report = useMemo(() => data && { ...data,
    academic_year: data.academic_year === filters.academic_year ? yearLabel || data.academic_year : data.academic_year,
    semester: data.semester === filters.semester ? semesterLabel || data.semester : data.semester },
  [data, filters.academic_year, filters.semester, yearLabel, semesterLabel]);
  const policy = attendancePolicy(profile);
  const attendance = useMemo(() => summarizeAttendance(report, target, policy, timetable), [report, target, policy, timetable]);
  const refreshDate = refreshedAt ? dateLabel(refreshedAt, { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const heading = navigation.find(([id]) => id === tab)?.[1] || 'Today';
  const loadingReports = ['internals', 'attendance', 'timetable'].some((name) => moduleStatus[name].state === 'loading');
  const navKeys = useMemo(() => new Map(navigation.map(([id], index) => [String(index + 1), id])), []);
  const schedule = useMemo(() => {
    if (!timetable) return null;
    const names = new Map(data?.courses.map((course) => [course.code.toUpperCase(), course.name]));
    return { ...timetable, entries: timetable.entries.map((entry) => ({
      ...entry, course_name: entry.course_name || names.get(entry.course_code.toUpperCase()),
    })) };
  }, [data?.courses, timetable]);

  useEffect(() => {
    function shortcuts(event) {
      const element = event.target;
      const typing = element instanceof HTMLElement && (element.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName));
      if (event.key === 'Escape') { setPaletteOpen(false); return; }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault(); setPaletteOpen((open) => !open); return;
      }
      if (!typing && event.altKey && navKeys.has(event.key)) {
        event.preventDefault(); setTab(navKeys.get(event.key));
      }
    }
    window.addEventListener('keydown', shortcuts);
    return () => window.removeEventListener('keydown', shortcuts);
  }, [navKeys]);

  return <main className={`dashboard ${light ? 'light' : ''} ${sidebarCollapsed ? 'sidebar-collapsed' : ''} ${tab === 'internals' ? 'printing-internals' : ''}`}>
    <aside className="dashboard-sidebar no-print">
      <button type="button" className="dashboard-brand" onClick={() => setTab('today')} aria-label="KLU ST home">
        <span className="brand-mark">K<span>.</span></span><span className="brand-word">KLU ST<small>STUDENT SPACE</small></span>
      </button>
      <button type="button" className="sidebar-collapse" onClick={() => setSidebarCollapsed((current) => !current)}
        aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
        {sidebarCollapsed ? '›' : '‹'}
      </button>
      <p className="nav-section-label">WORKSPACE</p>
      <nav aria-label="Main navigation">{navigation.map(([id, label, Icon], index) =>
        <button key={id} type="button" onClick={() => setTab(id)} aria-current={tab === id ? 'page' : undefined}>
          <PageIcon icon={Icon} /><span>{label}</span><kbd>Alt {index + 1}</kbd></button>)}</nav>
      <div className="sidebar-bottom">
        <button type="button" className="shortcut-button" onClick={() => setPaletteOpen(true)}><Search aria-hidden="true" size={17} /> Search <kbd>Ctrl K</kbd></button>
        <button type="button" className="theme-row" onClick={() => setLight(!light)}>{light ? <Moon aria-hidden="true" size={16} /> : <Sun aria-hidden="true" size={16} />}{light ? 'Dark appearance' : 'Light appearance'}<span className="theme-switch" /></button>
        <div className="connection-row"><span /> {imported ? 'Imported records' : 'ERP connected'} <button type="button" className="logout-button" onClick={onLogout} disabled={!!busy}><LogOut aria-hidden="true" size={14} /> {imported ? 'Clear' : 'Sign out'}</button></div>
      </div>
    </aside>
    <nav className="mobile-navigation no-print" aria-label="Main navigation">
      {navigation.slice(0, 4).map(([id, label, Icon]) => <button key={id} type="button" onClick={() => setTab(id)} aria-current={tab === id ? 'page' : undefined}>
        <PageIcon icon={Icon} /><span>{label === 'Weekly timetable' ? 'Week' : label}</span></button>)}
      <button type="button" onClick={() => setPaletteOpen(true)} aria-label="Search pages and courses">
        <Search aria-hidden="true" size={18} /><span>Search</span></button>
      <button type="button" onClick={() => setTab(tab === 'settings' ? 'profile' : 'settings')} aria-current={tab === 'profile' || tab === 'settings' ? 'page' : undefined}>
        <Settings2 aria-hidden="true" size={18} /><span>More</span></button>
    </nav>
    <div className="dashboard-main">
      <header className="dashboard-header no-print">
        <div><p className="term-label">{tab === 'today' ? 'KLU ST · STUDENT SPACE' : term || 'YOUR PERSONAL ACADEMIC SPACE'}</p>
          <h1 className={tab === 'today' ? 'sr-only' : undefined}>{heading}</h1></div>
        <div className="header-actions">
          <button className="header-search secondary" type="button" onClick={() => setPaletteOpen(true)}><Search aria-hidden="true" size={16} /> Search <kbd>Ctrl K</kbd></button>
          <div className="header-avatar" aria-label={data?.student_name || 'Student'}>{data?.student_name?.[0]?.toUpperCase() || 'K'}</div>
        </div>
      </header>
       {imported && <p className="dashboard-error" role="status">Imported snapshot — not live or verified ERP records. Re-import to update. <button type="button" className="secondary no-print" onClick={onLogout} disabled={!!busy}>Clear records</button></p>}
      <form className="period-form no-print" onSubmit={onFetch}>
        <span className="period-caption">ACADEMIC PERIOD</span>
        <label><span className="sr-only">Academic year</span><select aria-label="Academic year" value={filters.academic_year} onChange={onYear} disabled={!!busy || !filters.academic_years.length}>
          <option disabled value="">Academic year</option>{filters.academic_years.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label><span className="sr-only">Semester</span><select aria-label="Semester" value={filters.semester} onChange={onSemester} disabled={!!busy || !filters.semesters.length}>
          <option disabled value="">Semester</option>{filters.semesters.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}</select></label>
        <button className="period-submit" disabled={!!busy || loadingReports || !filters.academic_year || !filters.semester}>{imported ? 'Import updated records' : data ? 'Refresh records' : 'Load records'} <span aria-hidden="true">↗</span></button>
      </form>
      {!!busy && <p className="module-message" role="status">{busy}</p>}
      {tab !== 'today' && moduleStatus.internals.state === 'loading' &&
        <p className="module-message" role="status">Fetching marks...</p>}
      {onExport && <button className="secondary no-print" type="button" onClick={onExport}>Export records (JSON)</button>}
      {!busy && !filters.academic_years.length && <button className="secondary reload-filters no-print" type="button" onClick={onReloadFilters}>Reload ERP filters</button>}
      {!!error && <p className="dashboard-error no-print" role="alert">{error}</p>}
      {!!busy && <div className="dashboard-loading no-print" role="status"><span className="sr-only">{busy}</span><i /><i /><i /></div>}
      {tab === 'today' && <Today {...{ data, target, term, attendance, moduleStatus, onRetryModule, profile }} timetable={schedule}
        openTab={setTab} refreshDate={refreshDate} imported={imported} />}
      {tab === 'weekly' && <Timetable timetable={schedule} status={moduleStatus.timetable} campus={profile?.campus}
        onRefresh={() => onRetryModule('timetable')} />}
      <div hidden={tab !== 'internals'} className="internals-view">
        <ModuleMessage status={moduleStatus.plans} label="evaluation plans" onRetry={() => onRetryModule('plans')} />
        {report && (moduleStatus.internals.state === 'ready' || report.courses.length) ? <Internals data={report} />
          : moduleStatus.internals.state === 'idle' && <p className="empty-panel">Choose an academic period to load internals.</p>}
      </div>
      <div hidden={tab !== 'attendance'} className="attendance-view">
        <ModuleMessage status={moduleStatus.attendance} label="attendance" onRetry={() => onRetryModule('attendance')} />
        <ModuleMessage status={profileStatus} label="academic profile" onRetry={onRetryProfile} />
        {(moduleStatus.attendance.state === 'ready' || Array.isArray(report?.attendance)) &&
          <Attendance data={report} summary={attendance} {...{ target, setTarget, profile, policy, timetable }}
            onRefresh={() => onRetryModule('attendance')}
            refreshing={moduleStatus.attendance.state === 'loading'} />}
        {moduleStatus.attendance.state === 'idle' && <p className="empty-panel">Choose an academic period to load attendance.</p>}
      </div>
      {tab === 'profile' && <Profile data={report} {...{ profile, policy, profileStatus, onRetryProfile, term, refreshDate, onLogout, imported }} />}
      {tab === 'settings' && <Settings light={light} setLight={setLight} target={target} setTarget={setTarget} imported={imported} />}
      <footer className="dashboard-footer no-print"><span>KLU ST <span aria-hidden="true">·</span> Student space</span><span>{imported ? 'Private to this browser tab · imported records' : 'Private to your authenticated ERP session'}</span></footer>
    </div>
    <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} onNavigate={setTab} courses={data?.courses} />
  </main>;
}
