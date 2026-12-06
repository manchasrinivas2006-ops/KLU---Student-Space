import { decimal, formatNumber, attendance, simulateAttendance, summarizeAttendance } from './calculations.mjs';
import { ATTENDANCE_POLICIES, LTPS } from './attendance-policy.mjs';

function rational(numerator, denominator) {
  let a = numerator < 0n ? -numerator : numerator;
  let b = denominator;
  while (b) [a, b] = [b, a % b];
  if (!a) return [0n, 1n];
  return [numerator / a, denominator / a];
}

export function calculateWeightedMarks(obtainedText, maximumText, weightText) {
  const obtained = decimal(obtainedText);
  const maximum = decimal(maximumText);
  const weight = decimal(weightText);
  if (!obtained || !maximum || !weight || obtained[0] < 0n || maximum[0] <= 0n || weight[0] < 0n
    || obtained[0] * maximum[1] > maximum[0] * obtained[1]) return null;
  return rational(obtained[0] * maximum[1] * weight[0], obtained[1] * maximum[0] * weight[1]);
}

export function addScores(scores) {
  return scores.reduce((total, value) => rational(total[0] * value[1] + value[0] * total[1], total[1] * value[1]), [0n, 1n]);
}

export function weightedMarksLabel(obtained, maximum, weight) {
  const result = calculateWeightedMarks(obtained, maximum, weight);
  return result ? formatNumber(result) : null;
}

export function publicAttendance(attended, conducted, target) {
  return attendance(attended, conducted, target, '');
}

export function publicRecovery(attended, conducted, target, remaining, futureAttended, futureMissed) {
  return simulateAttendance(attended, conducted, target, remaining || '', futureAttended || '', futureMissed || '');
}

export function publicWeightedAttendance(values, target, policyId) {
  const policy = ATTENDANCE_POLICIES.find(({ id }) => id === policyId);
  if (!policy) return null;
  const attendanceRows = Object.entries(LTPS).map(([name, component]) => ({
    course_code: 'MANUAL', course_name: 'Manual estimate', component, attended: values[name]?.attended ?? '',
    conducted: values[name]?.conducted ?? '',
  }));
  const summary = summarizeAttendance({ courses: [], attendance: attendanceRows }, target, policy, null);
  return summary.courses[0]?.stats ?? null;
}

export function formatPublicScore(score) {
  return score ? formatNumber(score) : '—';
}
