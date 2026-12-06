import { ATTENDANCE_POLICIES, LTPS } from './attendance-policy.mjs';
import { KLVZA_TIMING_PATTERNS } from './campus-period-patterns.mjs';

const landingPages = {
  '/kl-timetable': {
    kicker: 'PRIVATE SCHEDULE · PUBLIC EXPLANATION',
    title: 'Understand your KL University timetable',
    introduction: 'KLU ST is an independent student space. Its KL timetable view is private: when an approved ERP integration is configured, a signed-in student can review the timetable returned for their own selected academic period.',
    sections: [
      {
        heading: 'What the KLU timetable view can show',
        paragraphs: [
          'The student dashboard can organize timetable entries into a weekly schedule and show a current or upcoming class when the required schedule and campus timing information are available. It does not publish student timetables on this public page.',
          'A KL University class schedule is only as current as the underlying ERP response and any verified timing configuration. If data or timing is missing, the app should show that limitation rather than invent a class or clock time.',
        ],
      },
      {
        heading: 'Use the private student space',
        paragraphs: [
          'Public visitors can read these explanations without signing in. The private dashboard requires an authenticated ERP session and is not an official KL University service.',
        ],
      },
    ],
    links: [
      { href: '/kl-period-timings', label: 'How configured class and period timings work' },
      { href: '/guides#organize-timetable', label: 'Read the timetable planning guide' },
      { href: '/app', label: 'Open the private student sign-in' },
    ],
    sourceNote: 'For the authoritative schedule, check the current timetable in your official student ERP account and any current campus notices. KLU ST does not expose or republish private schedules here.',
  },
  '/kl-internals-calculator': {
    kicker: 'LOCAL MARKS ESTIMATES',
    title: 'Estimate weighted KL University internal marks',
    introduction: 'Use the KLU ST internals calculator with values you enter yourself. It runs in your browser and does not ask for ERP credentials or submit your calculator inputs.',
    sections: [
      {
        heading: 'Weighted marks formula',
        paragraphs: [
          'For a simple weighted component, estimated contribution = (marks obtained ÷ maximum marks) × component weight. For example, 18 out of 20 for a component weighted at 10 marks contributes 9 estimated weighted marks.',
          'The KL internals calculator adds components only when each input is valid. It cannot infer unpublished weights, best-of rules, moderation, or missing assessment-plan values.',
        ],
      },
      {
        heading: 'Provisional results are not official marks',
        paragraphs: [
          'KLU ST can display ERP-published weighted values and clearly label supported estimates in the private dashboard. A provisional estimate is not a finalized university result; when the ERP publishes an official weighted score, that value takes precedence.',
          'Compare any manual result with the assessment plan and current ERP record for the correct course and term. Different courses can use different components and evaluation rules.',
        ],
      },
    ],
    links: [
      { href: '/tools#internal-marks-calculator', label: 'Open the local internal marks calculator' },
      { href: '/tools#weighted-marks-calculator', label: 'Calculate one weighted component' },
      { href: '/guides#evaluation-plans', label: 'Understand course evaluation plans' },
      { href: '/guides#provisional-marks', label: 'How provisional marks are treated' },
    ],
    sourceNote: 'Use the latest course evaluation plan and finalized marks shown in the official student ERP for your academic year and semester. This page does not reproduce confidential course handouts or claim a university grading rule.',
  },
  '/kl-attendance-calculator': {
    kicker: 'MANUAL ATTENDANCE ESTIMATE',
    title: 'Calculate an attendance percentage and recovery plan',
    introduction: 'Enter attended and conducted class counts in the public KL attendance calculator to estimate a percentage. Values are processed locally in your browser; no ERP sign-in is needed.',
    sections: [
      {
        heading: 'Attendance percentage formula',
        paragraphs: [
          'For an unweighted count, estimated attendance percentage = attended classes ÷ conducted classes × 100. The calculator also estimates how many consecutive future classes would need to be attended to reach the target you select.',
          'You can select 85% as a planning target or enter a different percentage. The calculator does not state that 85% is the official threshold for every course, campus, programme, or academic year.',
        ],
      },
      {
        heading: 'Check the official record before deciding',
        paragraphs: [
          'Attendance policies and counting methods can vary. A manual KL attendance percentage calculator cannot update or correct an ERP record and may not include departmental rules or exceptions.',
          'For weighted Lecture, Tutorial, Practical and Skill counts, use the LTPS estimate and verify the applicable policy before making an academic decision.',
        ],
      },
    ],
    links: [
      { href: '/tools#attendance-calculator', label: 'Open the attendance percentage calculator' },
      { href: '/tools#attendance-recovery-calculator', label: 'Estimate attendance recovery' },
      { href: '/kl-ltps-calculator', label: 'Understand the weighted LTPS estimate' },
      { href: '/guides#maintain-attendance', label: 'Read practical attendance planning guidance' },
    ],
    sourceNote: 'Use the current Attendance Register and the policy that applies to your programme and term in the official student ERP or university-issued academic rules. The calculator is not an eligibility decision.',
  },
  '/kl-ltps-calculator': {
    kicker: 'WEIGHTED ATTENDANCE · MANUAL INPUTS',
    title: 'Explore a weighted LTPS attendance estimate',
    introduction: 'LTPS refers here to Lecture, Tutorial, Practical and Skill components. The public KLU LTPS calculator combines the counts you enter using the application’s configured weight sets; it does not verify or announce official KL University policy.',
    sections: [
      {
        heading: 'How a weighted LTPS percentage is formed',
        paragraphs: [
          'The estimate is the sum of each component’s attended count multiplied by its selected weight, divided by the sum of each component’s conducted count multiplied by that same weight, then multiplied by 100.',
          'This differs from simply averaging four component percentages: conducted counts affect the combined denominator. A component with no conducted classes does not contribute a denominator.',
        ],
      },
      {
        heading: 'Application-configured weight sets',
        paragraphs: [
          'The values below describe the current calculator configuration only. They are not verified university rules, and the CSE-1 label is an application condition, not proof that the university has adopted these weights.',
        ],
      },
    ],
    links: [
      { href: '/tools#weighted-attendance-calculator', label: 'Open the weighted LTPS attendance calculator' },
      { href: '/tools#attendance-recovery-calculator', label: 'Plan attendance recovery' },
      { href: '/guides#weighted-ltps', label: 'Read how weighted LTPS calculations work' },
      { href: '/guides#attendance-weight-sets', label: 'Compare the app-configured weight sets' },
    ],
    sourceNote: 'Confirm component weights in the current official attendance policy for your campus, department, course and academic year. The dashboard’s application policy is an estimate and must not replace that source.',
  },
  '/kl-period-timings': {
    kicker: 'CAMPUS TIMINGS · CONFIGURATION EXPLAINED',
    title: 'How KL University class timings appear in KLU ST',
    introduction: 'The KLU ST timetable may use configured KLVZA period timings when an ERP timetable supplies period numbers but not clock times. These tables document the application’s current display mapping, not an official or universal KL University bell schedule.',
    sections: [
      {
        heading: 'Configured common morning periods',
        paragraphs: [
          'The local application mapping uses these morning period ranges for its recognized KLVZA timing patterns. A timetable entry can still carry its own ERP-provided times, which take precedence over configured values.',
        ],
      },
      {
        heading: 'Why afternoon timing patterns differ',
        paragraphs: [
          'The application supports three afternoon arrangements: period 6 can be treated as the lunch interval, can follow lunch, or can continue a period 5 class across the lunch boundary. The matching pattern depends on the timetable entries, not on a claim that one arrangement applies to every student.',
          'Breaks, campus, academic calendar and timetable changes can affect whether an expected time is accurate. A weekly schedule is not confirmation that a class will meet on a particular date.',
        ],
      },
    ],
    links: [
      { href: '/kl-timetable', label: 'Learn about the private KL timetable view' },
      { href: '/guides#organize-timetable', label: 'Plan around a weekly timetable' },
      { href: '/app', label: 'Sign in to view your own timetable' },
    ],
    sourceNote: 'Confirm current KL period timings through the official timetable or campus notice for your programme and date. The mapping below is editable app configuration and should not be used as an authoritative university schedule.',
  },
};

const patternLabels = {
  period6Lunch: 'Period 6 is the lunch interval',
  period6AfterLunch: 'Period 6 follows lunch',
  continuousPeriods5And6: 'Periods 5 and 6 are continuous',
};

function WeightTable() {
  return <div className="seo-data-table-wrap">
    <table className="seo-data-table">
      <caption>Current KLU ST calculator weights (application configuration)</caption>
      <thead><tr><th scope="col">Weight set</th>{Object.keys(LTPS).map((type) =>
        <th scope="col" key={type}>{type}</th>)}</tr></thead>
      <tbody>{ATTENDANCE_POLICIES.map((policy) => <tr key={policy.id}>
        <th scope="row">{policy.id === 'klvza-cse-1' ? 'KLVZA CSE-1 condition' : 'Standard estimate'}</th>
        {Object.keys(LTPS).map((type) => <td key={type}>{policy.weights[type]}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

function PeriodTables() {
  const firstPattern = KLVZA_TIMING_PATTERNS.period6Lunch;
  return <>
    <div className="seo-data-table-wrap">
      <table className="seo-data-table">
        <caption>Common morning periods in the current KLU ST mapping</caption>
        <thead><tr><th scope="col">Period</th><th scope="col">Configured start</th><th scope="col">Configured end</th></tr></thead>
        <tbody>{Object.entries(firstPattern.periods).filter(([period]) => Number(period) <= 5).map(([period, times]) =>
          <tr key={period}><th scope="row">{period}</th><td>{times[0]}</td><td>{times[1]}</td></tr>)}</tbody>
      </table>
    </div>
    <div className="timing-pattern-grid">{Object.entries(KLVZA_TIMING_PATTERNS).map(([key, pattern]) =>
      <section className="timing-pattern" key={pattern.id}>
        <h3>{patternLabels[key]}</h3>
        <div className="seo-data-table-wrap">
          <table className="seo-data-table">
            <caption>Configured afternoon periods</caption>
            <thead><tr><th scope="col">Period</th><th scope="col">Start</th><th scope="col">End</th></tr></thead>
            <tbody>{Object.entries(pattern.periods).filter(([period]) => Number(period) >= 6).map(([period, times]) =>
              <tr key={period}><th scope="row">{period}</th><td>{times[0]}</td><td>{times[1]}</td></tr>)}</tbody>
          </table>
        </div>
        <p><strong>Breaks:</strong> {pattern.breaks.map((item) => `${item.label} ${item.start}–${item.end}`).join(' · ')}</p>
      </section>)}</div>
  </>;
}

export function PublicLandingPage({ path }) {
  const page = landingPages[path];
  if (!page) return null;
  return <article className="public-content prose-page search-landing">
    <header className="public-page-heading">
      <p className="public-kicker">{page.kicker}</p>
      <h1>{page.title}</h1>
      <p>{page.introduction}</p>
    </header>
    {page.sections.map((section) => <section key={section.heading}>
      <h2>{section.heading}</h2>
      {section.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
      {path === '/kl-ltps-calculator' && section.heading === 'Application-configured weight sets' && <WeightTable />}
      {path === '/kl-period-timings' && section.heading === 'Configured common morning periods' && <PeriodTables />}
    </section>)}
    <section className="search-landing-links">
      <h2>Related student resources</h2>
      <ul>{page.links.map((link) => <li key={link.href}><a href={link.href}>{link.label}</a></li>)}</ul>
    </section>
    <p className="source-note"><strong>Check the source:</strong> {page.sourceNote}</p>
    <p className="independent-note">KLU ST is an independent student application, not the official KL University website or ERP.</p>
  </article>;
}
