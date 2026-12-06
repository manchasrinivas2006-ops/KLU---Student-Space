import { LTPS, academicPeriodsMatch, componentName } from './attendance-policy.mjs';

const zero = [0n, 1n];

function rational(numerator, denominator) {
  let a = numerator < 0n ? -numerator : numerator;
  let b = denominator;
  while (b) [a, b] = [b, a % b];
  return [numerator / a, denominator / a];
}

export function decimal(value) {
  const match = String(value ?? '').trim().match(/^([+-]?)(\d{1,9})(?:\.(\d{1,8}))?$/);
  if (!match) return null;
  const [, sign, whole, fraction = ''] = match;
  const n = BigInt(whole + fraction) * (sign === '-' ? -1n : 1n);
  return rational(n, 10n ** BigInt(fraction.length));
}

function add(a, b) { return rational(a[0] * b[1] + b[0] * a[1], a[1] * b[1]); }
function subtract(a, b) { return add(a, [-b[0], b[1]]); }
function multiply(a, b) { return rational(a[0] * b[0], a[1] * b[1]); }
function divide(a, b) { return rational(a[0] * b[1], a[1] * b[0]); }
function compare(a, b) { return a[0] * b[1] - b[0] * a[1]; }
function sum(values) { return values.reduce(add, zero); }
const hundred = [100n, 1n];
const percent = (part, total) => total[0] ? multiply(divide(part, total), hundred) : null;

export function formatNumber(value, digits = 2) {
  if (!value) return '—';
  const [n, d] = value;
  const scale = 10n ** BigInt(digits);
  const amount = (n < 0n ? -n : n) * scale;
  const rounded = (2n * amount + d) / (2n * d);
  const result = rounded.toString().padStart(digits + 1, '0');
  const formatted = digits ? `${result.slice(0, -digits)}.${result.slice(-digits)}` : result;
  return (n < 0n ? '−' : '') + formatted;
}

export function formatInternalTotal({ obtained, planned }) {
  const score = formatNumber(obtained);
  return obtained && planned ? `${score} / ${formatNumber(planned, planned[1] === 1n ? 0 : 2)}` : score;
}

export function progress(value) {
  if (!value || value[0] <= 0n) return 0;
  if (compare(value, hundred) >= 0n) return 100;
  return Number(value[0] * 10000n / value[1]) / 10000;
}

function assessmentKey(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    .replace(/\b(?:in ?sem(?:ester)?|semester in)\b/g, 'in semester').replace(/\bexam(?:ination)?\b/g, 'exam')
    .replace(/\bexam (ii|i)\b/g, (_, numeral) => `exam ${numeral === 'ii' ? '2' : '1'}`)
    .replace(/\balms\b/g, 'alm').replace(/\bmoocs\b/g, 'mooc');
}

const pendingLabel = /^(?:pending|not (?:uploaded|entered|published|evaluated)|yet to be (?:uploaded|entered|published))(?:[.!])?$/i;
const absentLabel = /\b(?:absent|withheld|unavailable|incomplete|not available)\b/i;
const positive = (number) => number && number[0] > 0n ? number : null;
const nonnegative = (number) => number && number[0] >= 0n ? number : null;
const weightNumber = (value) => nonnegative(decimal(String(value ?? '').trim().replace(/%$/, '')));

function ruleItems(list) {
  return list.replace(/,\s+(?:and|or)\s+/gi, ', ').split(/\s*,\s*|\s+(?:and|or)\s+/i);
}

function namedRule(rule) {
  const match = String(rule ?? '').trim().replace(/[.]$/, '')
    .match(/^(?:(average of best (\d+)|average|best) of|(either))\s+(.+)$/i);
  if (!match) return null;
  const choices = ruleItems(match[4]).map(assessmentKey);
  if (choices.length < 2 || choices.some((choice) => !choice) || new Set(choices).size !== choices.length) return null;
  const type = match[2] ? 'best' : (match[1] || match[3]).toLowerCase();
  const count = type === 'average' ? choices.length : Number(match[2] || 1);
  return count >= 1 && count <= choices.length ? { type, count, choices } : null;
}

function selectScores(rawScores, rule) {
  const ordered = [...rawScores].sort((a, b) => Number(compare(b, a)));
  const scores = ordered.slice(0, rule.count);
  return divide(sum(scores), [BigInt(scores.length), 1n]);
}

function questionKey(value) {
  return assessmentKey(value).replace(/^(?:question|q)\s*(?=\d)/, '').replace(/\s/g, '');
}

function questionTotal(questions, rule) {
  const valid = questions.filter(({ marks }) => marks !== null);
  const detailed = valid.filter(({ name }) => !/^co\s*\d/i.test(name));
  const scores = detailed.length ? detailed : valid;
  if (!rule) return scores.length ? { raw: sum(scores.map(({ marks }) => marks)) } : null;
  const parsed = namedRule(rule);
  if (!parsed) return null;
  const choiceKeys = parsed.choices.map(questionKey);
  if (new Set(choiceKeys).size !== choiceKeys.length || !choiceKeys.every((key) => /^\d+[a-z]?$/.test(key)
    && questions.filter(({ name }) => questionKey(name) === key).length === 1)) return null;
  const chosen = detailed.filter(({ name }) => choiceKeys.includes(questionKey(name)));
  if (parsed.type === 'either' ? chosen.length !== 1 : chosen.length !== choiceKeys.length) return null;
  const ordinary = detailed.filter(({ name }) => !choiceKeys.includes(questionKey(name)));
  return {
    raw: add(sum(ordinary.map(({ marks }) => marks)), selectScores(chosen.map(({ marks }) => marks), parsed)),
    rule: parsed.type,
  };
}

function applyAssessmentRules(rows) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const used = new Map();
  const candidates = [];
  for (const row of rows) {
    if (!row.canCalculate || row.weighted !== null || !row.maximum || !row.weight) continue;
    const rule = namedRule(row.rule);
    if (!rule || rule.type === 'either') continue;
    const sources = rule.choices.map((id) => byId.get(id));
    if (sources.some((source) => !source || source === row || source.rule || source.officialWeighted !== null
      || source.weight?.[0] > 0n || !source.maximum || compare(source.maximum, row.maximum) !== 0n)) continue;
    const scores = sources.map((source) => source.officialRaw ?? source.provisionalRaw);
    if (scores.some((value) => value === null || compare(value, row.maximum) > 0n)) continue;
    candidates.push({ row, rule, scores });
    rule.choices.forEach((id) => used.set(id, (used.get(id) ?? 0) + 1));
  }
  for (const { row, rule, scores } of candidates) {
    if (rule.choices.some((id) => used.get(id) > 1)) continue;
    const raw = selectScores(scores, rule);
    const weighted = multiply(divide(raw, row.maximum), row.weight);
    Object.assign(row, {
      provisionalRaw: raw, provisionalWeighted: weighted, weighted, pending: false,
      autoCalculated: true, awaitingWeightage: false, issue: '', displayRawText: formatNumber(raw),
      displayStatus: rule.type === 'average' ? 'Average calculated' : 'Best-of calculated',
      calculationRule: row.rule, calculationRaw: raw,
    });
  }
}

export function assessmentRows(course) {
  const grouped = new Map();
  function group(name) {
    const id = assessmentKey(name);
    if (!id) return null;
    if (!grouped.has(id)) grouped.set(id, { id, name, plans: [], marks: [], listed: false });
    return grouped.get(id);
  }
  for (const plan of course.plan?.components ?? []) group(plan.name)?.plans.push(plan);
  for (const name of course.assessments ?? []) {
    const row = group(name);
    if (row) row.listed = true;
  }
  for (const mark of course.marks ?? []) group(mark.assessment_name)?.marks.push(mark);
  const rows = Array.from(grouped.values(), (row) => {
    const ambiguous = row.plans.length > 1 || row.marks.length > 1;
    const plan = row.plans.length === 1 ? row.plans[0] : null;
    const mark = row.marks.length === 1 ? row.marks[0] : null;
    const rawValue = decimal(mark?.obtained_marks);
    const raw = nonnegative(rawValue);
    const weightedValue = decimal(mark?.weighted_marks);
    const official = nonnegative(weightedValue);
    const actualMax = positive(decimal(mark?.maximum_marks));
    const plannedMax = positive(decimal(plan?.maximum_marks));
    const maxConflict = actualMax && plannedMax && compare(actualMax, plannedMax) !== 0n;
    const maximum = maxConflict ? null : actualMax ?? plannedMax;
    const erpWeight = weightNumber(mark?.weightage);
    const plannedWeight = weightNumber(plan?.weightage);
    const conflict = erpWeight && plannedWeight && compare(erpWeight, plannedWeight) !== 0n;
    const weight = conflict ? null : plannedWeight ?? erpWeight;
    const rule = plan?.rule ?? course.plan?.rule;
    const unmatched = course.plan?.complete && !plan && !!mark;
    const officialStatus = mark?.status || '';
    const explicitPending = pendingLabel.test(officialStatus.trim());
    const unavailable = absentLabel.test(officialStatus);
    const publishedRaw = !ambiguous && !explicitPending && !unavailable ? raw : null;
    const usable = !ambiguous && !unmatched && !explicitPending && !unavailable;
    const provisionalUsable = !ambiguous && !unmatched && !unavailable;
    const questionRows = Object.entries(mark?.question_marks ?? {}).map(([name, value]) => {
      const text = String(value ?? '').trim();
      const parsed = text ? decimal(text) : null;
      return {
        name, value: text || null, marks: nonnegative(parsed),
        excluded: !!parsed && parsed[0] < 0n,
        status: text && !parsed ? text : null,
      };
    });
    const finalizedWeighted = !ambiguous ? official : null;
    const questionResult = !ambiguous && !unavailable && finalizedWeighted === null && (explicitPending || raw === null)
      ? questionTotal(questionRows, rule) : null;
    const provisionalRaw = questionResult?.raw ?? null;
    const weightedRaw = provisionalRaw ?? (usable && !rule ? raw : null);
    const provisionalWeighted = provisionalUsable && finalizedWeighted === null && weightedRaw !== null && maximum && weight
      && compare(weightedRaw, maximum) <= 0n
      ? multiply(divide(weightedRaw, maximum), weight) : null;
    const weighted = finalizedWeighted ?? provisionalWeighted;
    const posted = finalizedWeighted !== null || publishedRaw !== null;
    const autoCalculated = provisionalWeighted !== null;
    const awaitingWeightage = provisionalUsable && provisionalRaw !== null && provisionalWeighted === null && finalizedWeighted === null;
    const pending = !ambiguous && !unavailable && !posted && provisionalRaw === null
      && (explicitPending || !!mark || !!plan || row.listed);
    const displayStatus = ambiguous ? 'Review required'
      : finalizedWeighted !== null ? 'Finalized'
      : unavailable ? officialStatus || 'Unavailable'
      : autoCalculated ? ({ best: 'Best-of calculated', average: 'Average calculated' }[questionResult?.rule] ?? 'Auto-calculated')
      : awaitingWeightage ? 'Awaiting weightage'
      : pending ? 'Pending'
      : posted ? 'Raw marks posted' : 'Pending';
    const rawText = mark?.obtained_marks ?? (provisionalRaw !== null ? formatNumber(provisionalRaw) : null);
    const displayRawText = raw !== null ? mark.obtained_marks
      : provisionalRaw !== null ? formatNumber(provisionalRaw) : null;
    const issue = ambiguous ? 'Multiple matching rows. Review ERP.'
      : unavailable ? officialStatus || 'Marks are unavailable.'
      : unmatched ? 'No matching component in the verified handout.'
      : conflict || maxConflict ? 'ERP and the handout list different limits.'
      : rule && finalizedWeighted === null && provisionalWeighted === null ? 'The special assessment rule needs verified inputs before weighted marks can be calculated.'
      : awaitingWeightage ? 'The question-wise raw total is provisional. A verified maximum and weightage are required for weighted marks.'
      : posted && !weighted ? 'A verified maximum or weightage is missing, or the score exceeds it.' : '';
    return {
      ...row, mark, rawText, officialStatus, posted, pending, maximum, weight, weighted, issue,
      displayRawText, officialRaw: publishedRaw, finalizedWeighted, provisionalRaw, provisionalWeighted,
      officialWeighted: finalizedWeighted, rule, canCalculate: provisionalUsable,
      calculationRule: questionResult?.rule ? rule : null,
      calculationRaw: weightedRaw,
      questionRows, autoCalculated, awaitingWeightage, displayStatus, type: plan?.evaluation_type,
    };
  });
  applyAssessmentRules(rows);
  return rows;
}

export function summarizeInternals(rows, plan) {
  const finalizedRows = rows.filter(({ finalizedWeighted }) => finalizedWeighted !== null);
  const provisionalRows = rows.filter(({ provisionalWeighted }) => provisionalWeighted !== null);
  const weightedRows = rows.filter(({ weighted }) => weighted !== null);
  const missing = rows.filter(({ pending }) => pending);
  const obtained = sum(weightedRows.map(({ weighted }) => weighted));
  const officialObtained = finalizedRows.length ? sum(finalizedRows.map(({ finalizedWeighted }) => finalizedWeighted)) : null;
  const provisionalObtained = provisionalRows.length ? sum(provisionalRows.map(({ provisionalWeighted }) => provisionalWeighted)) : null;
  const uploaded = weightedRows.length && weightedRows.every(({ weight }) => weight) ? sum(weightedRows.map(({ weight }) => weight)) : null;
  const components = plan?.components ?? [];
  const planWeights = components.map(({ weightage }) => weightNumber(weightage));
  const distinct = new Set(components.map(({ name }) => assessmentKey(name))).size === components.length;
  const planSum = plan?.complete && distinct && planWeights.length && planWeights.every(Boolean) ? sum(planWeights) : null;
  const publishedTotal = weightNumber(plan?.internal_weightage);
  const planned = planSum && (!publishedTotal || compare(planSum, publishedTotal) === 0n) ? planSum : null;
  const countedRows = weightedRows.filter(({ id }) => components.some(({ name }) => assessmentKey(name) === id));
  const remaining = planned && countedRows.every(({ weight }) => weight)
    ? add(planned, multiply(sum(countedRows.map(({ weight }) => weight)), [-1n, 1n])) : null;
  return {
    obtained: weightedRows.length ? obtained : null, officialObtained, provisionalObtained,
    uploaded, planned, publishedTotal, overallPercentage: planned && weightedRows.length ? percent(obtained, planned) : null,
    pendingWeight: remaining ?? (missing.length && missing.every(({ weight }) => weight) ? sum(missing.map(({ weight }) => weight)) : null),
    performance: uploaded ? percent(obtained, uploaded) : null, postedCount: finalizedRows.length,
    provisionalCount: rows.filter(({ provisionalRaw, provisionalWeighted }) => provisionalRaw !== null || provisionalWeighted !== null).length,
    weightedCount: weightedRows.length, pendingCount: missing.length,
    partial: rows.some(({ posted, weighted, marks, provisionalRaw }) =>
      (posted && weighted === null) || (provisionalRaw !== null && weighted === null) || marks.length > 1),
  };
}

function integer(value) {
  return /^\d{1,9}$/.test(String(value ?? '')) ? BigInt(value) : null;
}

export function attendance(attendedText, conductedText, targetText, remainingText) {
  const attended = integer(attendedText);
  const conducted = integer(conductedText);
  const target = decimal(targetText);
  if (attended === null || conducted === null || attended > conducted || !positive(target) || compare(target, hundred) > 0n) return null;
  const [n, d] = divide(target, hundred);
  const surplus = attended * d - conducted * n;
  const misses = surplus > 0n ? surplus / n : 0n;
  const needed = surplus >= 0n ? 0n : n === d ? null : (-surplus + d - n - 1n) / (d - n);
  const remaining = integer(remainingText);
  return { percentage: conducted ? rational(100n * attended, conducted) : null, misses, needed,
    onTarget: conducted > 0n && surplus >= 0n, attainable: needed !== null && (remaining === null || remaining >= needed) };
}

export function simulateAttendance(attendedText, conductedText, target, remainingText, futureAttended, futureMissed) {
  const attended = integer(attendedText);
  const conducted = integer(conductedText);
  const take = futureAttended === '' ? 0n : integer(futureAttended);
  const skip = futureMissed === '' ? 0n : integer(futureMissed);
  const remaining = integer(remainingText);
  if ([attended, conducted, take, skip].includes(null)) return null;
  const planned = take + skip;
  if (remaining !== null && planned > remaining) return { beyondSchedule: true };
  return attendance(attended + take, conducted + planned, target, remaining === null ? null : remaining - planned);
}

function combinedStats(totals, target) {
  const percentTarget = positive(decimal(target));
  const percentage = percent(totals.attended, totals.conducted);
  const ratio = percentTarget && compare(percentTarget, hundred) <= 0n ? divide(percentTarget, hundred) : null;
  if (!ratio || !percentage) return { ...totals, percentage, onTarget: null, ratio: null };
  return { ...totals, percentage, ratio, onTarget: compare(percentage, percentTarget) >= 0n };
}

export function weightedClassTargets(stats, weight) {
  if (!stats?.ratio || !positive(weight)) return null;
  const margin = subtract(stats.attended, multiply(stats.ratio, stats.conducted));
  if (margin[0] >= 0n) {
    const [n, d] = divide(margin, multiply(stats.ratio, weight));
    return { misses: n / d, needed: 0n };
  }
  const increase = multiply(weight, subtract([1n, 1n], stats.ratio));
  if (!increase[0]) return { misses: 0n, needed: null };
  const [n, d] = divide([-margin[0], margin[1]], increase);
  return { misses: 0n, needed: (n + d - 1n) / d };
}

export function attendanceTone(stats) {
  if (!stats?.ratio) return '';
  if (stats.onTarget) return 'attendance-on-target';
  const gap = subtract(multiply(stats.ratio, hundred), stats.percentage);
  return compare(gap, [5n, 1n]) <= 0n ? 'attendance-near-target' : 'attendance-low';
}

export function simulateWeightedAttendance(stats, policy, target, future) {
  if (!stats || !policy) return null;
  let { attended, conducted } = stats;
  for (const type of Object.keys(LTPS)) {
    const weight = positive(decimal(policy.weights[type]));
    const countAttended = integer(future[type]?.attend || 0);
    const countMissed = integer(future[type]?.miss || 0);
    if (!weight || countAttended === null || countMissed === null) return null;
    attended = add(attended, multiply([countAttended, 1n], weight));
    conducted = add(conducted, multiply([countAttended + countMissed, 1n], weight));
  }
  return combinedStats({ attended, conducted }, target);
}

export function summarizeAttendance(data, target, policy, timetable) {
  const grouped = new Map();
  const courseNames = new Map((data?.courses ?? []).map(({ code, name }) => [code.toUpperCase(), name]));
  const scheduled = new Map();
  if (academicPeriodsMatch(data, timetable)) {
    for (const entry of timetable.entries) {
      const type = componentName(entry.class_type);
      if (!type) continue;
      const key = entry.course_code.toUpperCase();
      if (!scheduled.has(key)) scheduled.set(key, new Set());
      scheduled.get(key).add(type);
    }
  }
  const seen = new Set();
  for (const record of data?.attendance ?? []) {
    if (record.academic_year && record.semester && !academicPeriodsMatch(record, data)) continue;
    const key = record.course_code.toUpperCase();
    const type = componentName(record.component) ?? record.component;
    const identity = JSON.stringify([key, type, record.section, record.erp_year, record.erp_semester, record.from_date,
      record.conducted, record.attended, record.absent, record.tcbr, record.reported_percentage]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    if (!grouped.has(key)) {
      grouped.set(key, { code: record.course_code, name: record.course_name || courseNames.get(key), records: [] });
    }
    grouped.get(key).records.push({ ...record, component: type });
  }
  for (const [code] of scheduled) {
    if (!grouped.has(code)) grouped.set(code, { code, name: courseNames.get(code), records: [] });
  }
  const courses = Array.from(grouped, ([key, course]) => {
    const parts = course.records.filter(({ component }) => component !== 'Total').map((record) => {
      const attended = integer(record.attended);
      const conducted = integer(record.conducted);
      const validCounts = attended !== null && conducted !== null && attended <= conducted;
      const weight = policy && positive(decimal(policy.weights[record.component]));
      return {
        ...record, validCounts, percentage: validCounts ? percent([attended, 1n], [conducted, 1n]) : null,
        weight,
        weightedAttended: validCounts && weight ? multiply([attended, 1n], weight) : null,
        weightedConducted: validCounts && weight ? multiply([conducted, 1n], weight) : null,
        stats: attendance(record.attended, record.conducted, target, record.remaining),
      };
    });
    const absent = Object.keys(LTPS).filter((type) => parts.every(({ component }) => component !== type));
    const missing = absent.filter((type) => scheduled.get(key)?.has(type));
    const ambiguous = new Set(parts.map(({ component }) => component)).size !== parts.length;
    const complete = parts.length && !ambiguous && !missing.length && parts.every(({ weightedConducted }) => weightedConducted);
    const stats = complete ? combinedStats({
      attended: sum(parts.map(({ weightedAttended }) => weightedAttended)),
      conducted: sum(parts.map(({ weightedConducted }) => weightedConducted)),
    }, target) : null;
    return { ...course, parts, stats, absent, missing, ambiguous };
  });
  const comparable = courses.filter(({ stats }) => !!stats?.percentage);
  const overall = comparable.length ? combinedStats({
    attended: sum(comparable.map(({ stats }) => stats.attended)),
    conducted: sum(comparable.map(({ stats }) => stats.conducted)),
  }, target) : null;
  return {
    courses, overall, comparable: comparable.length,
    above: comparable.filter(({ stats }) => stats.onTarget === true),
    below: comparable.filter(({ stats }) => stats.onTarget === false),
  };
}
