import { useEffect, useState } from 'react';
import { AdSlot } from './AdSense.jsx';
import { ADSENSE_CONFIG, adsAllowedAtOrigin } from './adsense-config.mjs';
import { PUBLIC_PAGES, normalizePath, updatePublicMetadata } from './public-routes.mjs';
import { PublicLandingPage } from './PublicLandingPages.jsx';
import { PublicTools } from './PublicTools.jsx';
import './public.css';

export const guides = [
  {
    title: 'Understanding weighted LTPS attendance',
    id: 'weighted-ltps',
    paragraphs: [
      'A weighted attendance percentage gives different class components different influence. If a programme uses lecture, tutorial, practical and skill components, each may contribute a different number of attendance units. The overall percentage is the sum of weighted attended units divided by the sum of weighted conducted units, multiplied by 100.',
      'For example, weighting a component by one half means each of its attended and conducted classes contributes half a unit to the combined totals. It does not mean that component’s own percentage is simply multiplied and added to the other percentages. The denominator matters: a component with more conducted classes contributes more observations.',
      'Weight rules can depend on a department, campus, course or current academic policy. Do not assume one institution-wide formula. Confirm the currently applicable rule through official academic information before using a manual estimate to make an attendance decision.',
    ],
    links: [{ href: '/kl-ltps-calculator', label: 'Compare the app-configured LTPS weights' }, { href: '/tools#weighted-attendance-calculator', label: 'Try the manual LTPS calculator' }],
  },
  {
    title: 'Planning around an 85% attendance target',
    id: 'maintain-attendance',
    paragraphs: [
      'Check attendance regularly rather than waiting until the end of term. Compare your current percentage with the target that applies to your course, and note the number of classes still scheduled. A percentage without the underlying attended and conducted counts can conceal how much room remains.',
      'If a class is missed, estimate the number of future sessions needed to recover. The estimate assumes every future class is attended and that the target and counting rules remain unchanged. A weighted component can recover at a different pace from an unweighted count because its classes contribute different units.',
      'Keep a buffer for illness, timetable changes and records that have not yet updated. If an official register appears incorrect, ask the relevant academic office to review the official record; a calculator cannot amend it.',
    ],
    links: [{ href: '/kl-attendance-calculator', label: 'Calculate an attendance percentage' }, { href: '/tools#attendance-recovery-calculator', label: 'Estimate recovery classes' }],
  },
  {
    title: 'How to calculate weighted internal marks',
    id: 'internal-marks',
    paragraphs: [
      'A weighted component contribution is commonly expressed as the raw score divided by the component maximum, multiplied by the component weight. If a student earns 18 out of 20 for a component weighted at 10 marks, the contribution is 9 marks. Add contributions only when the assessment weights and scoring rules are known.',
      'An assessment may have a published weighted result that is not a simple proportion of its raw score. Special rules such as best-of choices, alternate questions, moderation or bonus marks can change the calculation. When an official weighted result exists, do not replace it with a personal proportional estimate.',
      'Check the component maximum, weight and status against the relevant official assessment record. Pending or provisional values should not be treated as finalized results.',
    ],
    links: [{ href: '/kl-internals-calculator', label: 'Understand the KL internals calculator' }, { href: '/tools#weighted-marks-calculator', label: 'Calculate a weighted component' }],
  },
  {
    title: 'Formative and summative assessments',
    id: 'assessment-types',
    paragraphs: [
      'Formative assessment is intended to give feedback during learning. Quizzes, practice work, lab exercises and drafts may help identify gaps before a larger evaluation. Their presence and weight vary by course.',
      'Summative assessment evaluates learning at a checkpoint or at the end of a unit. Exams, final projects or practical examinations may contribute to a course result, but local assessment plans differ. The label alone does not determine the mark weight.',
      'Use the current course assessment plan to understand how each item is counted. Treat a practice score as feedback unless the course rules explicitly say it contributes to an official grade.',
    ],
    links: [{ href: '/guides#evaluation-plans', label: 'How to read an evaluation plan' }],
  },
  {
    title: 'How provisional marks are calculated',
    id: 'provisional-marks',
    paragraphs: [
      'A provisional estimate is useful only when its inputs and assumptions are visible. A simple estimate may scale a raw score against a verified maximum and weight. Some assessment plans also describe a named average, best-of choice or question-level rule.',
      'If a rule cannot be matched to the available components unambiguously, or the maximum and weight are unknown, a reliable weighted estimate cannot be produced. Missing information should stay missing rather than being silently treated as zero.',
      'Provisional does not mean approved, published or final. Only the official academic record can confirm the result and any later revisions.',
    ],
    links: [{ href: '/kl-internals-calculator', label: 'Estimate weighted components locally' }, { href: '/guides#evaluation-plans', label: 'Check the course evaluation plan' }],
  },
  {
    title: 'How to check your KL University timetable',
    id: 'organize-timetable',
    paragraphs: [
      'In the private KLU ST student space, an authenticated ERP session can load the timetable for the selected academic year and semester. Review the selected period, weekday, course and room against the official ERP schedule; this public guide never displays a student timetable.',
      'Begin personal planning with fixed commitments: lectures, labs, tutorials, travel time and meals. Place recurring study blocks in the open parts of the week and allow a transition buffer between distant rooms or campuses.',
      'Use short review sessions soon after a class to consolidate notes, then reserve longer blocks for problem-solving and project work. Keep practical preparation close enough to the lab session that instructions and safety requirements are fresh.',
      'Revisit the plan after official timetable updates, assessment dates or a demanding week. A useful timetable is a flexible guide, not a measure of how productive a student ought to be every hour.',
    ],
    links: [{ href: '/kl-timetable', label: 'About the private KL timetable view' }, { href: '/kl-period-timings', label: 'See how configured class timings work' }],
  },
  {
    title: 'Semester study planning for engineering students',
    id: 'semester-planning',
    paragraphs: [
      'At the start of a semester, collect known assessment dates and recurring deadlines from official course sources. Map them onto a weekly view and identify clusters that need earlier preparation.',
      'Break a large task into concrete sessions: reading, practice questions, draft review, lab preparation and final revision. Estimate each session realistically and leave contingency time for unexpected work.',
      'Review the plan weekly. If a subject is taking longer than expected, change the next week’s allocation rather than trying to recover every lost hour in one sitting. Include rest and sleep in the plan.',
    ],
    links: [{ href: '/tools#study-timetable-planner', label: 'Create a weekly study-hours plan' }, { href: '/tools#exam-preparation-planner', label: 'Plan exam preparation' }],
  },
  {
    title: 'Preparing for laboratory examinations',
    id: 'laboratory-exams',
    paragraphs: [
      'Start with the experiment objectives, apparatus, safety precautions and the sequence of operations from material authorized for your course. Understand why each step is performed instead of memorizing a procedure without context.',
      'Practice interpreting observations, units, significant figures and sources of experimental error. Review how to present a result clearly and how to explain a deviation from an expected value.',
      'Use only the current instructions supplied by your instructor or institution. Laboratory procedures can differ between courses, and an online guide should never replace local safety rules or supervision.',
    ],
  },
  {
    title: 'Understanding CGPA and SGPA',
    id: 'cgpa-sgpa',
    paragraphs: [
      'SGPA usually summarizes grade points for a semester, while CGPA combines performance across multiple semesters. In a credit-weighted system, a course with more credits contributes more to the aggregate than a course with fewer credits.',
      'For a credit-weighted calculation, the general form is sum of (course credits × course grade points) ÷ sum of course credits. This is a general explanation, not a verified KL University formula; grade-point mapping, rounding, repeats and exclusions can differ by regulation.',
      'Exact formulas, grade-point mappings, rounding and treatment of repeats are defined by the institution and may change between regulations. A generic calculator cannot establish the official result without the correct credit and grading rules.',
      'Use the published regulation for your cohort and verify an official transcript or student record when making academic decisions. Avoid comparing values calculated under different grading schemes.',
    ],
  },
  {
    title: 'Time management for engineering students',
    id: 'time-management',
    paragraphs: [
      'Engineering study often alternates between concept learning, mathematical practice, programming, group work and laboratory preparation. Give each kind of work a dedicated block instead of treating every task as interchangeable.',
      'Choose a few clear priorities for each day, estimate the time needed, and schedule focused sessions with breaks. Keep one buffer block in the week for tasks that overrun or new deadlines.',
      'Track whether the plan is helping, not just whether every block was completed. If the schedule repeatedly fails, reduce the load, change the time of day or split the work into smaller steps.',
    ],
  },
  {
    title: 'How attendance recovery estimates work',
    id: 'attendance-recovery',
    paragraphs: [
      'For unweighted counts, a recovery estimate solves for the smallest number of future attended classes that would bring the combined ratio to a chosen target. It assumes every counted future class is attended and that the target and counting rules do not change.',
      'A weighted LTPS estimate uses weighted conducted and attended units instead of a simple class count. Its result can differ from a standard attendance percentage, especially when components have different weights or attendance totals.',
      'If the remaining timetable is limited, compare the estimated number with the actual scheduled classes. Always use the current official attendance record and policy for decisions.',
    ],
    links: [{ href: '/tools#attendance-recovery-calculator', label: 'Open the attendance recovery calculator' }, { href: '/kl-ltps-calculator', label: 'Review weighted LTPS estimates' }],
  },
  {
    title: 'Understanding attendance weight sets',
    id: 'attendance-weight-sets',
    paragraphs: [
      'The KLU ST public LTPS tool offers two application-configured sets. Its KLVZA CSE-1 condition uses Lecture 1, Tutorial 1, Practical 0.5 and Skill 0.25. Its standard estimate uses Lecture 1, Tutorial 0.25, Practical 0.5 and Skill 0.25.',
      'These values describe the current application configuration only. They are not verified KL University rules and should not be used to infer eligibility, compare students, or replace a department or campus policy.',
      'Use the weight set only if it matches the rule you have confirmed for your programme, campus, course and academic year. If you cannot verify it, treat any calculated percentage as an illustration rather than a decision aid.',
    ],
    links: [{ href: '/kl-ltps-calculator', label: 'See the configured LTPS calculator weights' }, { href: '/tools#weighted-attendance-calculator', label: 'Enter manual LTPS counts' }],
  },
  {
    title: 'How to read a course evaluation plan',
    id: 'evaluation-plans',
    paragraphs: [
      'Start by matching the plan to the course, academic period and assessment name shown in the official student ERP. Record each component’s maximum, contribution weight, status and any explicitly stated rule before adding marks.',
      'A published weighted score may not equal a proportional conversion of raw marks. Best-of choices, alternate questions, moderation, missing components and rounding can change the total. Do not estimate a rule from a course with a different plan.',
      'The private KLU ST dashboard can display plans returned by its configured ERP integration. Public calculators use only the values a visitor types and cannot fetch private course plans or confirm that an estimate is official.',
    ],
    links: [{ href: '/kl-internals-calculator', label: 'Estimate weighted internal marks' }, { href: '/tools#internal-marks-calculator', label: 'Enter assessment components locally' }],
  },
];

const faqs = [
  ['Is KLU ST an official KL University service?', 'No. KLU ST is an independent student application and is not operated, endorsed or authorized by KL University.'],
  ['Do I need ERP credentials to use the public tools?', 'No. The public calculators and planners use values you enter manually and do not request ERP credentials.'],
  ['Are public calculator results official?', 'No. They are educational estimates. Official attendance, internal marks and grading rules must be confirmed through current university records and guidance.'],
  ['Does KLU ST store my ERP password?', 'The frontend does not write an ERP password to localStorage. Depending on the configured approved sign-in mode, credentials are submitted to the approved ERP directly or relayed to the local backend for that request.'],
  ['Where are academic records stored?', 'The application displays retrieved records in the active app session. The local backend maintains session-scoped data in memory; the project does not configure a public academic-record database.'],
  ['Does KLU ST show advertisements?', 'Not by default. Advertising requires an explicit build configuration, real Google publisher and slot identifiers, Google approval, and an affirmative advertising choice.'],
  ['Can I use the private ERP app on a public deployment?', 'The bundled backend is loopback-only and is not intended to expose ERP access publicly. Do not deploy or connect ERP integration to a public service without appropriate university authorization and a separately reviewed security design.'],
  ['What if an official record appears wrong?', 'Use the official university channel to request a review. KLU ST cannot change ERP records or decide academic outcomes.'],
];

function readConsent() {
  try {
    const saved = localStorage.getItem('klu-st:public-ad-consent');
    return ['ads', 'essential'].includes(saved) ? saved : null;
  } catch {
    return null;
  }
}

function SiteHeader({ localErp }) {
  return <header className="public-header">
    <a className="public-brand" href="/" aria-label="KLU ST home"><span className="public-brand-mark">K.</span>
      <span>KLU ST<small>STUDENT SPACE</small></span></a>
    <nav className="public-nav" aria-label="Public navigation">
      <a href="/#features">Features</a><a href="/kl-timetable">Timetable</a>
      <a href="/guides">Guides</a><a href="/tools">Tools</a><a href="/about">About</a>
    </nav>
    <a className="public-button primary header-sign-in" href="/app">{localErp ? 'Sign in' : 'Student workspace'}</a>
  </header>;
}

function SiteFooter({ onPrivacyChoices, adsAllowed }) {
  return <footer className="public-footer">
    <div className="footer-main">
      <div className="footer-brand"><a className="public-brand" href="/"><span className="public-brand-mark">K.</span>
        <span>KLU ST<small>STUDENT SPACE</small></span></a>
        <p>An independent student productivity application. Not an official KL University website or service.</p></div>
      <div className="footer-links"><strong>Explore</strong><a href="/about">About</a><a href="/faq">FAQ</a>
        <a href="/guides">Student guides</a><a href="/tools">Free tools</a><a href="/contact">Contact</a></div>
      <div className="footer-links"><strong>Policies</strong><a href="/privacy-policy">Privacy policy</a>
        <a href="/terms-and-conditions">Terms and conditions</a><a href="/disclaimer">Disclaimer</a>
        {adsAllowed && <button type="button" className="footer-text-button" onClick={onPrivacyChoices}>Advertising choices</button>}</div>
      <div className="footer-links"><strong>KL student resources</strong>
        <a href="/kl-timetable">KL timetable</a><a href="/kl-internals-calculator">Internals calculator</a>
        <a href="/kl-attendance-calculator">Attendance calculator</a><a href="/kl-ltps-calculator">LTPS attendance</a>
        <a href="/kl-period-timings">Period timings</a></div>
    </div>
    <div className="footer-bottom"><span>© {new Date().getFullYear()} KLU ST · Student space</span>
      <span>Academic estimates are not official records.</span></div>
  </footer>;
}

function ConsentChoices({ enabled, open, onChoose, onClose }) {
  if (!enabled || !open) return null;
  return <section className="consent-panel" role="dialog" aria-labelledby="consent-title">
    <div><p className="public-kicker">PRIVACY CHOICE</p><h2 id="consent-title">Advertising preferences</h2>
      <p>Optional Google advertising may use cookies or similar technologies. Your choice is saved in this browser. Public calculator inputs and private ERP data are not sent as ad parameters.</p>
      <p>Where local law or Google policy requires a Google-certified consent platform, this preference panel is not a substitute for that certified platform.</p></div>
    <div className="consent-actions"><button className="public-button primary" type="button" onClick={() => onChoose('ads')}>Allow advertising</button>
      <button className="public-button quiet" type="button" onClick={() => onChoose('essential')}>Continue without advertising</button>
      <button className="public-button quiet" type="button" onClick={onClose}>Close</button></div>
  </section>;
}

function HomePage({ consent, adsAllowed, localErp }) {
  return <div className="public-content">
    <section className="public-hero">
      <div className="hero-orb" aria-hidden="true" />
      <p className="public-kicker"><span className="kicker-spark" /> YOUR STUDENT SPACE</p>
      <h1>Your Smart Student Companion for KL University</h1>
      <p className="public-hero-copy">Understand your KL timetable, estimate internal marks, plan weighted attendance and see upcoming classes in one independent student workspace.</p>
      <div className="hero-actions"><a className="public-button primary" href="/app">Open student space <span aria-hidden="true">↗</span></a>
        <a className="public-button secondary" href="/tools">Explore free tools</a></div>
      <p className="independent-note">Independent student application · Not affiliated with or endorsed by KL University</p>
    </section>
    <section className="feature-section" id="features">
      <header className="public-section-heading"><p className="public-kicker">BUILT FOR THE SEMESTER</p>
        <h2>Less tab-hopping.<br /><span>More headspace.</span></h2>
        <p>Keep useful academic context together while staying in control of your own decisions.</p></header>
      <div className="feature-grid">
        <article className="feature-card"><span className="feature-icon violet" aria-hidden="true">◷</span><p className="public-kicker">01 · YOUR WEEK</p>
          <h3>KL timetable and upcoming classes</h3><p>Review the private daily and weekly schedule returned for your authenticated ERP session. Current and upcoming class indicators depend on available timetable data and verified campus timings.</p>
          <a href="/kl-timetable">How the KL timetable works <span aria-hidden="true">↗</span></a></article>
        <article className="feature-card"><span className="feature-icon sky" aria-hidden="true">◌</span><p className="public-kicker">02 · STAY INFORMED</p>
          <h3>KL attendance and LTPS estimates</h3><p>Explore manual attendance and recovery calculations, or a weighted LTPS estimate with clearly identified application-configured weights.</p>
          <a href="/kl-attendance-calculator">Open attendance calculators <span aria-hidden="true">↗</span></a></article>
        <article className="feature-card"><span className="feature-icon blue" aria-hidden="true">∑</span><p className="public-kicker">03 · MARKS, EXPLAINED</p>
          <h3>KL internals calculator</h3><p>Estimate weighted marks from values you enter locally. Understand how evaluation plans and provisional marks differ from finalized ERP results.</p>
          <a href="/kl-internals-calculator">Learn about weighted internals <span aria-hidden="true">↗</span></a></article>
        <article className="feature-card wide-feature"><div><span className="feature-icon lavender" aria-hidden="true">↗</span>
          <p className="public-kicker">04 · LOOK AHEAD</p><h3>Academic performance, at a glance</h3>
          <p>Review your academic period, course evaluation plans, attendance and upcoming schedule by importing your own academic records, or locally after signing in through an approved ERP integration. Private student records are not published on public pages or included in advertising parameters.</p></div>
          <a className="feature-cta" href="/app">{localErp ? 'Continue to sign in' : 'Open student workspace'} <span aria-hidden="true">→</span></a></article>
      </div>
    </section>
    <section className="home-resource-section" aria-labelledby="student-resources-title">
      <header className="public-section-heading"><p className="public-kicker">KL UNIVERSITY STUDENT TOOLS</p>
        <h2 id="student-resources-title">Start with the question you have.</h2>
        <p>Public explanations and calculators use manual inputs only. They are separate from private ERP records.</p></header>
      <div className="home-resource-grid">
        <a href="/kl-timetable"><strong>KL University timetable</strong><span>Private weekly schedule and upcoming-class overview</span></a>
        <a href="/kl-period-timings"><strong>Class and period timings</strong><span>How configured campus timing patterns are used</span></a>
        <a href="/kl-internals-calculator"><strong>KL internals calculator</strong><span>Weighted marks formula and local calculator</span></a>
        <a href="/kl-attendance-calculator"><strong>Attendance percentage</strong><span>Manual percentage and recovery estimates</span></a>
        <a href="/kl-ltps-calculator"><strong>Weighted LTPS attendance</strong><span>Lecture, Tutorial, Practical and Skill estimate</span></a>
        <a href="/guides#evaluation-plans"><strong>Evaluation plan guide</strong><span>Read component maxima, weights and status carefully</span></a>
      </div>
    </section>
    <section className="public-callout"><div><p className="public-kicker">YOUR INPUTS STAY YOURS</p><h2>Start with a number.<br /><span>Keep it on your device.</span></h2>
      <p>Public calculators run in your browser and do not ask for ERP access. No public student account is needed.</p></div>
      <a className="public-button primary" href="/tools">Browse student tools <span aria-hidden="true">↗</span></a></section>
    <section className="public-faq-preview"><div><p className="public-kicker">GOOD TO KNOW</p><h2>Student-first, by design.</h2>
      <p>KLU ST is an independent project. Public guidance and estimates are not a substitute for current official university records or rules.</p></div>
      <a className="public-button secondary" href="/faq">Read the FAQs</a></section>
    <AdSlot consent={consent} allowed={adsAllowed} />
  </div>;
}

function AboutPage() {
  return <article className="public-content prose-page">
    <header className="public-page-heading"><p className="public-kicker">ABOUT KLU ST</p><h1>A student space, built independently.</h1>
      <p>KLU ST is a student productivity application for organizing academic information and making everyday planning easier.</p></header>
    <section><h2>What it is for</h2><p>The application brings a student’s authenticated timetable, attendance information and internal assessment records into one interface when an approved ERP integration is configured. It also offers public calculators and study-planning tools that work from values entered by the visitor.</p>
      <p>Some features depend on data that the university ERP actually returns. When a value, schedule time or assessment rule cannot be verified, the application should say so instead of inventing one.</p></section>
    <section><h2>Independent and unaffiliated</h2><p>KLU ST is not the official KL University website, is not operated by KL University and does not claim university endorsement. The name is used to describe the student context for which this independent tool was made.</p>
      <p>Any public use of the ERP integration must be separately authorized by the university and reviewed for the deployment environment. The included backend is designed to run locally and does not expose a public ERP service.</p></section>
    <section><h2>How we approach estimates</h2><p>Calculators make their inputs and formulas visible. Attendance and marks estimates are educational aids only; official records, published rules and decisions come from the university and its authorized staff.</p></section>
  </article>;
}

function ContactPage() {
  return <article className="public-content prose-page">
    <header className="public-page-heading"><p className="public-kicker">CONTACT</p><h1>Reach the project responsibly.</h1>
      <p>There is no verified public support email or postal address configured for this installation, so this page does not invent one.</p></header>
    <section className="contact-notice"><h2>For this version</h2><p>If you received KLU ST through a student group, course or project owner, use the same channel through which it was provided to request help. The maintainer should publish a monitored contact channel here before promoting the public site.</p>
      <p>For errors in official attendance, timetable or marks, contact the appropriate university office through its official channel; KLU ST cannot correct ERP data.</p></section>
    <section><h2>Please do not send secrets</h2><p>Never send an ERP password, CAPTCHA answer, MFA code, session cookie, student ID, private timetable or personal marks through an advertising or public contact form. This site does not provide a public form for collecting those details.</p></section>
  </article>;
}

function PrivacyPage() {
  return <article className="public-content prose-page">
    <header className="public-page-heading"><p className="public-kicker">PRIVACY</p><h1>Privacy policy</h1>
      <p>Effective 6 December 2026 · This policy describes this application’s current code and its optional, separately configured advertising.</p></header>
    <section><h2>Independent service and data controller</h2><p>KLU ST is an independent student application and is not the official KL University website. A public contact for the maintainer has not yet been configured. The site host and network providers may process connection data such as an IP address and request time under their own policies.</p></section>
    <section><h2>Public pages and calculator inputs</h2><p>Public calculator and planner values are processed in the browser. The current tools do not submit those values to an application API, create a student account, or save the calculations to localStorage. Inputs remain in the open page until it is closed or refreshed. Do not enter identifying or confidential information into a public tool.</p></section>
    <section><h2>Imported academic records</h2><p>The hosted student workspace reads academic JSON files only in browser memory. It does not upload these records, save them in browser storage or send them to advertisements. Records clear on refresh, closing the tab, or choosing Clear records. Import only your own records. Downloaded JSON files are your responsibility and should be kept private.</p></section>
    <section><h2>ERP sign-in and academic records</h2><p>The private application is served at <code>/app</code> and requires an active sign-in for academic API endpoints. Depending on the integration approved and configured by the operator, sign-in details go directly to the approved university endpoint or are relayed through the local backend for that sign-in request. The frontend does not save ERP passwords in localStorage.</p>
      <p>In relay mode, the local backend associates the session with a random HttpOnly, SameSite=Strict cookie, marked Secure when the request uses HTTPS. The documented session limits are 30 minutes idle and four hours maximum. The backend keeps session and academic data in memory, not in a configured public student-record database. The frontend holds returned academic data in active application state and clears it on logout, expiry or application reset. Do not use this private integration on a public host without university authorization and a separately assessed deployment.</p>
      <p>In direct mode, credentials and CAPTCHA information are submitted to the configured approved provider; the application’s local API does not receive those fields. The provider may set its own cookies under its own policy. Never share credentials, CAPTCHA or MFA codes with the project maintainer.</p></section>
    <section><h2>Local browser storage and cookies</h2><p>The private app stores presentation preferences, selected page, sidebar state and attendance target in localStorage. It does not store the ERP password there. Relay-mode session association uses the HttpOnly cookie described above; JavaScript cannot read its value. This public site stores an optional advertising choice in localStorage if advertising is enabled. No public calculator values are retained by the application.</p></section>
    <section><h2>Advertising and third-party cookies</h2><p>Advertising is disabled by default. If the operator configures a genuine Google publisher ID and slot, enables ads after Google approval, and you choose to allow advertising, Google’s AdSense script may receive technical information from your browser and may use cookies or similar technologies for ad delivery, measurement, fraud prevention and, where permitted, personalization. Google’s own privacy disclosures and controls apply.</p>
      <p>Ads are restricted to public pages with educational content. The script is not included in the private dashboard bundle, and the application does not send student names, IDs, session tokens, attendance or marks as ad targeting parameters. Third-party scripts still execute on a public page where enabled; do not enter private information there.</p>
      <p>Choose “Continue without advertising” in the consent panel or reopen “Advertising choices” in the footer to change your choice. The choice is stored only in this browser. In regions where Google or law requires a Google-certified consent management platform, a basic site preference is not sufficient; the operator must integrate an approved certified CMP before enabling ads for those visitors.</p></section>
    <section><h2>Retention and choices</h2><p>Public calculations are temporary browser state. The private backend’s session-scoped information is held in memory and is removed on logout, expiry or server shutdown. Browser display preferences can be cleared through browser site-data settings. Public-site ad choice can be changed through the footer control when ads are configured.</p></section>
    <section><h2>Policy changes and contact</h2><p>This policy should be reviewed before a public production launch. A monitored maintainer contact must be published before users are invited to rely on the service. This page does not claim that the current implementation satisfies every jurisdiction’s legal requirements.</p></section>
  </article>;
}

function TermsPage() {
  return <article className="public-content prose-page">
    <header className="public-page-heading"><p className="public-kicker">TERMS</p><h1>Terms and conditions</h1>
      <p>Use of the independent KLU ST website and its educational tools is subject to these practical terms.</p></header>
    <section><h2>Independent, educational service</h2><p>KLU ST is not an official KL University service and does not have authority to represent the university. The public tools and guides are provided for general student planning and learning.</p></section>
    <section><h2>Estimates and official records</h2><p>Results depend on the values and assumptions supplied. They may omit local rules, updates, exceptions or unpublished assessment decisions. Do not treat an estimate as an official grade, attendance record, eligibility decision or guarantee. Confirm important decisions through current official records and university channels.</p></section>
    <section><h2>ERP access</h2><p>Private ERP features may only be used through a university-approved integration and in accordance with the university’s access rules. Users must not attempt to bypass authentication, access another person’s records or deploy the integration publicly without authorization.</p></section>
    <section><h2>Responsible use and availability</h2><p>Do not use the site to upload or expose passwords, session cookies, CAPTCHA responses, MFA codes or another person’s academic information. Public pages may change or become unavailable. No public contact channel or service-level commitment is configured in this version.</p></section>
    <section><h2>Third-party services</h2><p>Optional advertising, if enabled after approval and consent, is supplied by Google and subject to its own terms and privacy disclosures. External services are not represented as endorsed by KLU ST or KL University.</p></section>
    <section><h2>Updates</h2><p>These terms should be reviewed by the operator and updated with a maintainer contact and applicable jurisdiction before public commercial deployment. Continued use after an update indicates acceptance of the revised terms to the extent permitted by law.</p></section>
  </article>;
}

function DisclaimerPage() {
  return <article className="public-content prose-page">
    <header className="public-page-heading"><p className="public-kicker">IMPORTANT INFORMATION</p><h1>Disclaimer</h1>
      <p>KLU ST helps organize information; it does not replace the institution that publishes or decides it.</p></header>
    <section><h2>No university affiliation or endorsement</h2><p>KLU ST is an independent student application. It is not the official KL University website, is not operated by the university, and does not claim university approval or endorsement.</p></section>
    <section><h2>Academic estimates</h2><p>Public calculators and private dashboard estimates are informational only. Results can be wrong if inputs, weightage, semester rules, published marks or records are incomplete or have changed. The application cannot determine eligibility, promotion, examination access or final grades.</p></section>
    <section><h2>Timetable and availability</h2><p>Timetable displays depend on authenticated data and, for clock-based status, verified campus timings and teaching dates. An expected weekly pattern is not proof that a class will occur on a particular date. Check official notices for changes.</p></section>
    <section><h2>Use official sources</h2><p>Confirm attendance, internal marks, policies, safety procedures and academic decisions using current official university records and instructions. No result on this independent site changes an official record.</p></section>
  </article>;
}

function FaqPage() {
  return <article className="public-content prose-page">
    <header className="public-page-heading"><p className="public-kicker">FAQ</p><h1>Questions, answered.</h1>
      <p>What the public site does, what it does not do, and how the private academic workspace is kept separate.</p></header>
    <div className="faq-list">{faqs.map(([question, answer]) => <details className="faq-item" key={question}>
      <summary>{question}</summary><p>{answer}</p></details>)}</div>
    <a className="public-inline-link" href="/contact">Contact and privacy guidance <span aria-hidden="true">↗</span></a>
  </article>;
}

function GuidesPage({ consent, adsAllowed }) {
  return <div className="public-content guides-layout">
    <div><header className="public-page-heading"><p className="public-kicker">STUDENT FIELD NOTES</p><h1>KL University student guides for the semester</h1>
      <p>Original, practical KL University student guides for planning study and understanding academic numbers. Always check the current rule for your own course and academic year.</p></header>
      <div className="guides-list">{guides.slice(0, 5).map((guide) => <GuideArticle guide={guide} key={guide.id} />)}</div>
      <AdSlot consent={consent} allowed={adsAllowed} />
      <div className="guides-list">{guides.slice(5).map((guide) => <GuideArticle guide={guide} key={guide.id} />)}</div>
    </div>
    <aside className="guides-aside"><div className="guide-index"><p className="public-kicker">IN THIS GUIDE</p>
      {guides.map(({ title, id }) => <a key={id} href={`#${id}`}>{title}</a>)}</div>
      <AdSlot consent={consent} allowed={adsAllowed} /></aside>
  </div>;
}

function GuideArticle({ guide }) {
  return <article className="guide-article" id={guide.id}>
    <p className="public-kicker">STUDENT GUIDE</p><h2>{guide.title}</h2>
    {guide.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
    <p className="guide-source"><strong>Source check:</strong> University-specific thresholds, weights, dates and assessment rules must be verified against the current official student ERP record or the academic rules for your programme and year. This independent guide does not publish private course material.</p>
    {guide.links?.length > 0 && <ul className="guide-links">{guide.links.map((link) =>
      <li key={link.href}><a href={link.href}>{link.label}</a></li>)}</ul>}
  </article>;
}

function Breadcrumbs({ route }) {
  const metadata = PUBLIC_PAGES[route];
  if (!metadata || route === '/') return null;
  return <nav className="public-breadcrumbs" aria-label="Breadcrumb">
    <ol><li><a href="/">Home</a></li><li aria-current="page">{metadata.breadcrumb}</li></ol>
  </nav>;
}

export function PublicSite({ path, localErp = false }) {
  const route = normalizePath(path);
  const [consent, setConsent] = useState(null);
  const [consentOpen, setConsentOpen] = useState(false);
  const [adsAllowed, setAdsAllowed] = useState(false);

  useEffect(() => {
    setConsent(readConsent());
    setAdsAllowed(adsAllowedAtOrigin(import.meta.env.VITE_PUBLIC_SITE_URL, window.location.origin));
    updatePublicMetadata(
      route,
      import.meta.env.VITE_PUBLIC_SITE_URL,
      import.meta.env.VITE_GOOGLE_SITE_VERIFICATION,
      ADSENSE_CONFIG.verificationCode,
    );
  }, [route]);

  function chooseConsent(choice) {
    try { localStorage.setItem('klu-st:public-ad-consent', choice); } catch {}
    setConsent(choice);
    setConsentOpen(false);
  }

  const notFound = !Object.hasOwn(PUBLIC_PAGES, route);
  let page;
  if (route === '/') page = <HomePage consent={consent} adsAllowed={adsAllowed} localErp={localErp} />;
  else if (route.startsWith('/kl-') && Object.hasOwn(PUBLIC_PAGES, route)) page = <PublicLandingPage path={route} />;
  else if (route === '/about') page = <AboutPage />;
  else if (route === '/contact') page = <ContactPage />;
  else if (route === '/privacy-policy') page = <PrivacyPage />;
  else if (route === '/terms-and-conditions') page = <TermsPage />;
  else if (route === '/disclaimer') page = <DisclaimerPage />;
  else if (route === '/faq') page = <FaqPage />;
  else if (route === '/guides') page = <GuidesPage consent={consent} adsAllowed={adsAllowed} />;
  else if (route === '/tools') page = <PublicTools consent={consent} />;
  else page = <article className="public-content prose-page not-found"><p className="public-kicker">404 · NOT FOUND</p>
    <h1>This page isn’t here.</h1><p>Check the address or return to the KLU ST home page.</p><a className="public-button primary" href="/">Go home</a></article>;

  return <div className="public-site">
    <a className="skip-link" href="#main-content">Skip to content</a>
    <SiteHeader localErp={localErp} />
    <main id="main-content" className="public-main"><Breadcrumbs route={route} />{page}</main>
    <SiteFooter adsAllowed={ADSENSE_CONFIG.enabled && adsAllowed} onPrivacyChoices={() => setConsentOpen(true)} />
    {ADSENSE_CONFIG.enabled && adsAllowed && consent === null && !consentOpen && <aside className="consent-nudge" aria-label="Advertising choice">
      <p>Optional ads are off until you choose. <a href="/privacy-policy">Privacy details</a></p>
      <button type="button" className="public-button quiet" onClick={() => setConsentOpen(true)}>Choose</button>
    </aside>}
    <ConsentChoices enabled={ADSENSE_CONFIG.enabled && adsAllowed} open={consentOpen} onChoose={chooseConsent} onClose={() => setConsentOpen(false)} />
  </div>;
}
