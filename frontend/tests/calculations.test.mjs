import assert from 'node:assert/strict';
import test from 'node:test';
import { assessmentRows, attendance, formatNumber, simulateAttendance, summarizeInternals } from '../src/calculations.mjs';
import { latestAcademicYear, preferredSemester } from '../src/period.mjs';

const plan = (name, maximum_marks, weightage, rule) => ({ name, maximum_marks, weightage, rule });
const mark = (assessment_name, obtained_marks, maximum_marks, fields = {}) => ({ assessment_name, obtained_marks, maximum_marks, ...fields });

test('calculates the supplied quiz and in-semester exam examples', () => {
  const course = { plan: { components: [plan('Quiz', '100', '10'), plan('In-Semester Exam', '50', '14')] },
    marks: [mark('Quiz', '72', '100'), mark('In-sem examination', '42', '50')] };
  assert.deepEqual(assessmentRows(course).map((row) => formatNumber(row.weighted)), ['7.20', '11.76']);
});

test('distinguishes full plan weight, uploaded weight, and zero from pending', () => {
  const course = { plan: { complete: true, internal_weightage: '48', components: [plan('A', '100', '38'), plan('B', '50', '10')] },
    marks: [mark('A', '89.10', '100', { weighted_marks: '33.86' })] };
  const rows = assessmentRows(course);
  const result = summarizeInternals(rows, course.plan);
  assert.equal(formatNumber(result.obtained), '33.86');
  assert.equal(formatNumber(result.performance), '89.11');
  assert.equal(formatNumber(result.uploaded), '38.00');
  assert.equal(formatNumber(result.planned), '48.00');
  assert.equal(formatNumber(result.pendingWeight), '10.00');
  assert.equal(result.pendingCount, 1);
  course.marks.push(mark('B', '0', '50'));
  const scoreWithZero = summarizeInternals(assessmentRows(course), course.plan);
  assert.equal(scoreWithZero.pendingCount, 0);
  assert.equal(formatNumber(scoreWithZero.uploaded), '48.00');
});

test('excludes negative, withheld and ambiguous marks without assigning zero', () => {
  const course = { plan: { complete: true, components: ['A', 'B', 'C'].map((name) => plan(name, '10', '5')) },
    marks: [mark('A', '-1', '10'), mark('B', '9', '10', { status: 'Withheld' }), mark('C', '1', '10'), mark('c', '2', '10')] };
  const rows = assessmentRows(course);
  assert.ok(rows.every(({ weighted }) => weighted === null));
  assert.equal(rows[0].rawText, '-1');
  assert.equal(rows[1].officialStatus, 'Withheld');
  assert.match(rows[2].issue, /Multiple/);
  assert.equal(summarizeInternals(rows, course.plan).obtained, null);
});

test('keeps special scoring out of proportional weighting and includes official weighted scores without a published maximum', () => {
  const course = { plan: { components: [plan('A', '10', '5', 'Best of three'), plan('B', '10')] }, marks: [mark('A', '8', '10')] };
  const rows = assessmentRows(course);
  const result = summarizeInternals(rows, course.plan);
  assert.equal(result.planned, null);
  assert.equal(result.obtained, null);
  assert.match(rows[0].issue, /special/);
  course.marks[0].weighted_marks = '4';
  course.marks.push(mark('B', '7', '10', { weighted_marks: '3' }));
  const published = summarizeInternals(assessmentRows(course), course.plan);
  assert.equal(formatNumber(published.obtained), '7.00');
  assert.equal(published.uploaded, null);
  assert.equal(published.performance, null);
});

test('provisionally sums the supplied IAS question marks to exactly 32', () => {
  const course = {
    plan: { complete: true, components: [plan('IAS', '50', '14')] },
    marks: [mark('IAS', 'A', '-1', {
      weighted_marks: 'A', weightage: '-1',
      question_marks: {
        '2A': '2', '2B': '3', '2C': '4', '2D': '3', '3': '-2', '4': '7', '5': '-2', '6': '7',
        '1A': '1', '1B': '1', '1C': '1', '1D': '1', '1E': '1', '1F': '1',
      },
    })],
  };
  const [row] = assessmentRows(course);
  assert.equal(formatNumber(row.provisionalRaw), '32.00');
  assert.equal(formatNumber(row.provisionalWeighted), '8.96');
  assert.equal(row.displayStatus, 'Auto-calculated');
  assert.equal(row.posted, false);
  const total = summarizeInternals([row], course.plan);
  assert.equal(formatNumber(total.provisionalObtained), '8.96');
  assert.equal(formatNumber(total.obtained), '8.96');
  assert.equal(total.postedCount, 0);
  assert.equal(total.provisionalCount, 1);
});

test('ignores negative sentinels while preserving zero, decimals, and nonnumeric question statuses', () => {
  const course = {
    plan: { components: [plan('Exam', '20', '10')] },
    marks: [mark('Exam', 'A', '-1', { weighted_marks: 'A', question_marks: {
      '1A': '-1', '1B': '-2', '1C': '0', '1D': '1.25', 'CO1': 'A', 'CO2': null,
    } })],
  };
  const [row] = assessmentRows(course);
  assert.equal(formatNumber(row.provisionalRaw), '1.25');
  assert.equal(formatNumber(row.provisionalWeighted), '0.63');
  assert.equal(row.questionRows.find(({ name }) => name === 'CO1').status, 'A');
  assert.equal(row.questionRows.find(({ name }) => name === 'CO2').marks, null);
  assert.equal(row.questionRows.find(({ name }) => name === '1C').marks[0], 0n);
});

test('shows provisional raw marks without inventing maximum marks or weightage', () => {
  const missingMaximum = {
    plan: { components: [plan('Exam', null, '10')] },
    marks: [mark('Exam', 'A', '-1', { question_marks: { '1A': '8' } })],
  };
  const [noMaximum] = assessmentRows(missingMaximum);
  assert.equal(noMaximum.displayStatus, 'Awaiting weightage');
  assert.equal(formatNumber(noMaximum.provisionalRaw), '8.00');
  assert.equal(noMaximum.provisionalWeighted, null);
  assert.equal(noMaximum.maximum, null);

  const missingWeight = {
    plan: { components: [plan('Exam', '20', null)] },
    marks: [mark('Exam', 'A', '20', { weighted_marks: 'A', question_marks: { '1A': '8' } })],
  };
  const [noWeight] = assessmentRows(missingWeight);
  assert.equal(noWeight.displayStatus, 'Awaiting weightage');
  assert.equal(noWeight.weight, null);
  assert.equal(noWeight.weighted, null);
});

test('uses official raw totals with verified weighting before provisional question marks', () => {
  const course = {
    plan: { components: [plan('Exam', '50', '14')] },
    marks: [mark('Exam', '32', '-1', { weighted_marks: 'A', weightage: '-1', question_marks: { '1A': '40' } })],
  };
  const [row] = assessmentRows(course);
  assert.equal(row.displayStatus, 'Auto-calculated');
  assert.equal(formatNumber(row.provisionalWeighted), '8.96');
  assert.equal(row.officialWeighted, null);
  assert.equal(row.provisionalRaw, null);
});

test('preserves finalized zero weighted marks as official results', () => {
  const [row] = assessmentRows({
    plan: { components: [plan('Exam', '50', '14')] },
    marks: [mark('Exam', '0', '50', { weighted_marks: '0' })],
  });
  assert.equal(row.displayStatus, 'Finalized');
  assert.equal(formatNumber(row.finalizedWeighted), '0.00');
  assert.equal(row.provisionalRaw, null);
});

test('keeps fully unavailable assessments unavailable and blocks unverified choice rules', () => {
  const unavailable = assessmentRows({
    plan: { complete: true, components: [plan('Exam', '20', '10')] },
    marks: [mark('Exam', 'A', '-1', { weighted_marks: 'A' })],
  })[0];
  assert.equal(unavailable.provisionalRaw, null);
  assert.equal(unavailable.weighted, null);
  assert.equal(unavailable.pending, true);

  const choiceRule = assessmentRows({
    plan: { components: [plan('Exam', '20', '10', 'Best of two questions')] },
    marks: [mark('Exam', 'A', '-1', { question_marks: { '1A': '8', '1B': '7' } })],
  })[0];
  assert.equal(choiceRule.provisionalRaw, null);
  assert.match(choiceRule.issue, /assessment rule/);
});

test('prefers finalized ERP weighting and replaces provisional marks on refresh without duplication', () => {
  const course = {
    plan: { components: [plan('Exam', '50', '14')] },
    marks: [mark('Exam', 'A', '-1', { weighted_marks: 'A', question_marks: { '1A': '32' } })],
  };
  const provisional = assessmentRows(course);
  assert.equal(formatNumber(summarizeInternals(provisional, course.plan).obtained), '8.96');

  course.marks = [mark('Exam', '35', '50', { weighted_marks: '9.80', question_marks: { '1A': '32' } })];
  const refreshed = assessmentRows(course);
  const total = summarizeInternals(refreshed, course.plan);
  assert.equal(refreshed.length, 1);
  assert.equal(refreshed[0].displayStatus, 'Finalized');
  assert.equal(refreshed[0].provisionalRaw, null);
  assert.equal(formatNumber(total.officialObtained), '9.80');
  assert.equal(total.provisionalObtained, null);
  assert.equal(formatNumber(total.obtained), '9.80');
});

test('reports pending only when uploaded or question-wise marks are genuinely absent', () => {
  const rows = assessmentRows({
    assessments: ['Not uploaded', 'No marks yet', 'Questions uploaded'],
    plan: { components: [plan('Not uploaded', '20', '10'), plan('No marks yet', '20', '10'), plan('Questions uploaded', '20', '10')] },
    marks: [
      mark('Not uploaded', null, '20', { status: 'Pending' }),
      mark('Questions uploaded', null, '-1', { status: 'Pending', question_marks: { '1A': '2' } }),
    ],
  });
  assert.equal(rows.find(({ name }) => name === 'Not uploaded').displayStatus, 'Pending');
  assert.equal(rows.find(({ name }) => name === 'No marks yet').displayStatus, 'Pending');
  assert.equal(rows.find(({ name }) => name === 'Questions uploaded').displayStatus, 'Auto-calculated');
});

test('uses the supplied handout scale with course-component aliases', () => {
  const components = [plan('MOOCs Review', '40', '5'), plan('Continuous Evaluation - Lab Exercise', '50', '10'),
    plan('ALM', '40', '15'), plan('Lab In Semester Exam', '50', '6'), plan('Semester in Exam-II', '50', '12'), plan('Semester in Exam-I', '50', '12')];
  const course = { plan: { components, complete: true, internal_weightage: '60', external_weightage: '40' }, marks: [
    mark('MOOC Review', '32', '40'), mark('Continuous Evaluation - Lab Exercise', '40', '50'), mark('ALMs', '30', '40'),
    mark('Lab In-Sem Exam', '35', '50'), mark('In Semester Exam 2', '42', '50'), mark('In Semester Exam 1', '36', '50'),
  ] };
  const total = summarizeInternals(assessmentRows(course), course.plan);
  assert.equal(formatNumber(total.obtained), '46.17');
  assert.equal(formatNumber(total.planned), '60.00');
  assert.equal(total.partial, false);
});

test('attendance uses exact floors and ceilings, including the 85% boundary', () => {
  assert.equal(formatNumber(attendance(24, 34, '85').percentage), '70.59');
  assert.equal(attendance(24, 34, '85').needed, 33n);
  assert.equal(attendance(85, 100, '85').misses, 0n);
  assert.equal(attendance(85, 99, '85').misses, 1n);
  assert.equal(attendance(84, 100, '85').needed, 7n);
  assert.equal(attendance(84, 100, '85', 6).attainable, false);
  assert.equal(attendance(84, 100, '85', 7).attainable, true);
  assert.equal(attendance(5, 5, '100').misses, 0n);
  assert.equal(attendance(4, 5, '100').needed, null);
  assert.equal(attendance(0, 0, '85').percentage, null);
  assert.equal(attendance(6, 5, '85'), null);
});

test('applies named averages and best-of rules without counting attempt marks twice', () => {
  const attempts = [mark('Quiz 1', '6', '10'), mark('Quiz 2', '8', '10'), mark('Quiz 3', '0', '10')];
  const average = { name: 'Quiz Summary', maximum_marks: '10', weightage: '5', rule: 'Average of Quiz 1, Quiz 2 and Quiz 3' };
  const course = { marks: attempts, plan: { components: [average] } };
  let rows = assessmentRows(course);
  assert.equal(rows[0].displayStatus, 'Average calculated');
  assert.equal(formatNumber(summarizeInternals(rows, course.plan).obtained), '2.33');
  average.rule = 'Average of best 2 of Quiz 1, Quiz 2 and Quiz 3';
  rows = assessmentRows(course);
  assert.equal(rows[0].displayStatus, 'Best-of calculated');
  assert.equal(formatNumber(summarizeInternals(rows, course.plan).obtained), '3.50');
  attempts[0].weighted_marks = '2';
  rows = assessmentRows(course);
  assert.equal(rows[0].weighted, null);
  assert.equal(formatNumber(summarizeInternals(rows, course.plan).obtained), '2.00');
});

test('honors explicit alternative question groups and does not add course outcome aggregates twice', () => {
  const score = mark('Exam', 'A', '-1', { question_marks: { Q1: '4', Q2A: '8', Q2B: '-2', CO1: '12' } });
  const exam = plan('Exam', '20', '10', 'Either Q2A or Q2B');
  const course = { marks: [score], plan: { components: [exam] } };
  const [row] = assessmentRows(course);
  assert.equal(formatNumber(row.provisionalWeighted), '6.00');
  score.question_marks.Q2B = '7';
  assert.equal(assessmentRows(course)[0].provisionalWeighted, null);
  exam.rule = null;
  delete score.question_marks.Q2B;
  assert.equal(formatNumber(assessmentRows(course)[0].provisionalRaw), '12.00');
});

test('class simulations account for attended, missed, and available classes', () => {
  const result = simulateAttendance(17, 20, '85', 15, '2', '1');
  assert.equal(formatNumber(result.percentage), '82.61');
  assert.equal(result.needed, 4n);
  assert.equal(result.onTarget, false);
  assert.equal(simulateAttendance(17, 20, '85', 2, '2', '1').beyondSchedule, true);
});

test('selects the latest ERP year and odd semester by their actual option values', () => {
  const years = [
    { value: '16', label: '2024-2025' },
    { value: '19', label: '2025-2026' },
    { value: '29', label: '2026-2027' },
  ];
  assert.equal(latestAcademicYear(years).value, '29');
  assert.equal(preferredSemester([
    { value: '1', label: 'Odd Sem' },
    { value: '2', label: 'Even Sem' },
  ], '2'), '1');
  assert.equal(preferredSemester([{ value: 'x', label: 'Summer Term' }], 'x'), 'x');
});
