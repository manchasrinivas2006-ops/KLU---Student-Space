export function latestAcademicYear(options) {
  const parsed = (options ?? []).flatMap((option) => {
    const match = String(option.label ?? '').match(/\b(20\d{2})\s*[-–—]\s*(20\d{2}|\d{2})\b/);
    if (!match) return [];
    const end = Number(match[2].length === 2 ? `20${match[2]}` : match[2]);
    return [{ option, end }];
  });
  return parsed.reduce((latest, item) => !latest || item.end > latest.end ? item : latest, null)?.option ?? null;
}

export function preferredSemester(options, currentValue) {
  const odd = (options ?? []).find(({ label }) => /\bodd\b/i.test(label));
  if (odd) return odd.value;
  return (options ?? []).some(({ value }) => value === currentValue) ? currentValue : '';
}
