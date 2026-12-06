export const DEFAULT_ATTENDANCE_TARGET = '85';

export const LTPS = Object.freeze({
  Lecture: 'L', Tutorial: 'T', Practical: 'P', Skill: 'S',
});

const cse1Policy = Object.freeze({
  id: 'klvza-cse-1',
  weights: Object.freeze({ Lecture: '1', Tutorial: '1', Practical: '0.5', Skill: '0.25' }),
});
const standardPolicy = Object.freeze({
  id: 'standard-ltps',
  weights: Object.freeze({ Lecture: '1', Tutorial: '0.25', Practical: '0.5', Skill: '0.25' }),
});

export const ATTENDANCE_POLICIES = Object.freeze([cse1Policy, standardPolicy]);

function normalizedName(value) {
  return String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[‐‑‒–—―]/g, '-').toUpperCase().replace(/\s+/g, ' ').trim();
}

function hasCampusCode(value, code) {
  return new RegExp(`(?:^|[^A-Z0-9])${code}(?:$|[^A-Z0-9])`).test(value);
}

function isCseOneDepartment(value) {
  const department = normalizedName(value);
  return /(?:^|[^A-Z0-9])CSE(?:\s*-\s*|\s*)1(?:$|[^A-Z0-9])/.test(department)
    || /(?:^|[^A-Z0-9])(?:DEPARTMENT\s+OF\s+)?COMPUTER\s+SCIENCE\s+AND\s+ENGINEERING\s*-\s*1(?:$|[^A-Z0-9])/.test(department);
}

export const academicKey = (value) => String(value ?? '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '');
export const termKey = (value) => academicKey(String(value ?? '').replace(/\bsem(?:ester)?\b/gi, ''));
export function academicPeriodsMatch(left, right) {
  return !!left?.academic_year && !!left.semester && !!right?.academic_year && !!right.semester
    && academicKey(left.academic_year) === academicKey(right.academic_year) && termKey(left.semester) === termKey(right.semester);
}

export function attendancePolicy(profile) {
  const campus = normalizedName(profile?.campus);
  const department = normalizedName(profile?.department);
  const campusKnownElsewhere = !!campus && !hasCampusCode(campus, 'KLVZA');
  const klvzaIdentified = hasCampusCode(campus, 'KLVZA')
    || (!campus && hasCampusCode(department, 'KLVZA'));
  return !campusKnownElsewhere && klvzaIdentified && isCseOneDepartment(department)
    ? cse1Policy : standardPolicy;
}

export function componentName(value) {
  const name = String(value ?? '').trim().toLowerCase();
  return Object.keys(LTPS).find((type) => type.toLowerCase() === name || LTPS[type].toLowerCase() === name);
}
