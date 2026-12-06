import re

from pydantic import BaseModel


class AcademicProfile(BaseModel):
    department: str | None = None
    campus: str | None = None
    regulation: str | None = None


DEPARTMENT_GROUP = re.compile(
    r'^(?:cse|(?:department\s+of\s+)?computer\s+science\s+(?:and|&)\s+engineering)\s*(?:-\s*)?(\d+)$',
    re.I,
)


def academic_profile(fields: dict[str, list[str]]) -> AcademicProfile:
    def field(name):
        values = {' '.join(item.split()).strip(' :–—-') for item in fields.get(name, [])}
        values = {value for value in values if value and len(value) <= 120 and value.casefold() not in {'n/a', 'na', 'none'}}
        return next(iter(values)) if len(values) == 1 else None

    department = field('department')
    campus = field('campus')
    if department:
        department = re.sub(r'\s*[–—]\s*', ' - ', department)
        # A leading ERP identifier is independent of the trailing department group.
        department = re.sub(r'^\d+\s*-\s*', '', department)
        prefix = re.match(r'^(KL[A-Z]{2,6})\s*-\s*(.+)$', department, re.I)
        if prefix:
            campus = campus or prefix[1].upper()
            department = prefix[2]
        if group := DEPARTMENT_GROUP.fullmatch(department):
            department = f'CSE-{int(group[1])}'
    if campus and re.fullmatch(r'KL[A-Z]{2,6}', campus, re.I):
        campus = campus.upper()
    return AcademicProfile(department=department, campus=campus, regulation=field('regulation'))


# Return only the requested profile labels from the authenticated document.
PROFILE_FIELDS = r'''() => {
  const aliases = new Map([
    ['current department', 'department'], ['campus', 'campus'], ['current campus', 'campus'],
    ['regulation', 'regulation'], ['regulation name', 'regulation'], ['academic regulation', 'regulation'],
  ]);
  const fields = {};
  const normalize = (str) => str.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
  for (const label of document.querySelectorAll('td, th, label, dt, strong, b, span')) {
    const field = aliases.get(normalize(label.textContent));
    if (!field || !label.checkVisibility()) continue;
    const cell = label.closest('td, th');
    const item = label.closest('.form-group, .control-group');
    const candidate = cell?.nextElementSibling || label.nextElementSibling;
    const element = label.control || candidate || item?.querySelector('input, select, .form-control-static');
    const value = element?.selectedOptions?.[0]?.label || element?.value || element?.textContent?.trim();
    if (value) (fields[field] ??= []).push(value);
  }
  return fields;
}'''
