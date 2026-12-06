import re
from collections.abc import Iterable
from datetime import date
from decimal import Decimal
from io import BytesIO

from bs4 import BeautifulSoup
from pydantic import BaseModel, Field

from .models import Mark
from .results import normalized, semester_key, text


class AssessmentPlan(BaseModel):
    name: str
    maximum_marks: str | None = None
    weightage: str | None = None
    evaluation_type: str | None = None
    rule: str | None = None


class EvaluationPlan(BaseModel):
    source: str
    components: list[AssessmentPlan]
    course_code: str | None = None
    course_name: str | None = None
    complete: bool = False
    internal_weightage: str | None = None
    external_weightage: str | None = None
    rule: str | None = None


class AcademicCourse(BaseModel):
    code: str
    name: str | None = None
    assessments: list[str] = Field(default_factory=list)
    marks: list[Mark] = Field(default_factory=list)
    plan: EvaluationPlan | None = None
    handout_available: bool = False


class AttendanceRecord(BaseModel):
    course_code: str
    course_name: str | None = None
    component: str
    section: str | None = None
    conducted: int | None = None
    attended: int | None = None
    absent: int | None = None
    tcbr: int | None = None
    academic_year: str | None = None
    semester: str | None = None
    erp_year: str | None = None
    erp_semester: str | None = None
    from_date: str | None = None
    reported_percentage: str | None = None
    remaining: int | None = None


class TimetableEntry(BaseModel):
    day: str
    course_code: str
    course_name: str | None = None
    class_type: str
    section: str | None = None
    room: str | None = None
    start_period: int
    end_period: int
    period_count: int
    start_time: str | None = None
    end_time: str | None = None


class TeachingCalendar(BaseModel):
    starts_on: date
    ends_on: date
    exceptions: list[date] = Field(default_factory=list)


class TimetableData(BaseModel):
    academic_year: str
    semester: str
    entries: list[TimetableEntry]
    periods: list[int] = Field(default_factory=list)
    timings_verified: bool = False
    calendar: TeachingCalendar | None = None
    warnings: list[str] = Field(default_factory=list)


def apply_timetable_configuration(data: TimetableData, config: dict) -> None:
    """Apply only explicit clock ranges and calendar information from a verified source."""
    if not isinstance(config, dict) or not config.get('source'):
        return
    slot_times = config.get('periods')
    if isinstance(slot_times, dict):
        times = {}
        for period in data.periods:
            slot = slot_times.get(str(period))
            if (isinstance(slot, list) and len(slot) == 2 and all(isinstance(value, str) and re.fullmatch(
                r'(?:[01]\d|2[0-3]):[0-5]\d', value
            ) for value in slot) and slot[0] < slot[1]):
                times[period] = slot
        for entry in data.entries:
            slots = range(entry.start_period, entry.end_period + 1)
            if all(slot in times for slot in slots) and all(
                times[slot][1] <= times[slot + 1][0] for slot in range(entry.start_period, entry.end_period)
            ):
                entry.start_time = times[entry.start_period][0]
                entry.end_time = times[entry.end_period][1]
        data.timings_verified = bool(data.entries) and all(entry.end_time for entry in data.entries)
        if data.timings_verified:
            data.warnings.clear()
        elif any(entry.end_time for entry in data.entries):
            data.warnings = ['Some classes have campus times. The remaining classes are shown by period number.']
    calendars = config.get('calendars')
    if isinstance(calendars, dict):
        term = calendars.get(f'{data.academic_year} | {data.semester}')
        if term:
            try:
                calendar = TeachingCalendar.model_validate(term)
            except ValueError:
                return
            if calendar.starts_on <= calendar.ends_on:
                data.calendar = calendar


class DashboardData(BaseModel):
    academic_year: str
    semester: str
    student_name: str | None = None
    courses: list[AcademicCourse]
    course_list_verified: bool = False
    attendance: list[AttendanceRecord] | None = None
    warnings: list[str] = Field(default_factory=list)


def courses_from_marks(marks: list[Mark]) -> list[AcademicCourse]:
    courses: dict[str, AcademicCourse] = {}
    for mark in marks:
        if mark.course_code:
            course = courses.setdefault(normalized(mark.course_code), AcademicCourse(code=mark.course_code, name=mark.course_name))
            course.marks.append(mark)
    return list(courses.values())


def html_tables(html: str, *, preserve_lines: bool = False) -> list[list[list[str]]]:
    tables = []
    for table in BeautifulSoup(html, 'html.parser').select('table'):
        cells: dict[tuple[int, int], str] = {}
        grid = []
        for index, row in enumerate(table.find_all('tr')):
            if row.find_parent('table') is not table:
                continue
            column = 0
            for cell in row.find_all(['td', 'th'], recursive=False):
                while (index, column) in cells:
                    column += 1
                dimensions = []
                for attribute in ('rowspan', 'colspan'):
                    value = cell.get(attribute, '1')
                    dimensions.append(min(80, max(1, int(value))) if value.isascii() and value.isdecimal() and len(value) <= 3 else 1)
                rows, columns = dimensions
                cell_text = '\n'.join(cell.stripped_strings) if preserve_lines else text(cell)
                for offset in range(rows):
                    for width in range(columns):
                        cells[index + offset, column + width] = cell_text
                column += columns
            while (index, column) in cells:
                column += 1
            grid.append([cells.pop((index, col), '') for col in range(column)])
        tables.append(grid)
    return tables


DAY_NAMES = {
    'mon': 'Monday', 'monday': 'Monday', 'tue': 'Tuesday', 'tues': 'Tuesday', 'tuesday': 'Tuesday',
    'wed': 'Wednesday', 'wednesday': 'Wednesday', 'thu': 'Thursday', 'thur': 'Thursday',
    'thurs': 'Thursday', 'thursday': 'Thursday', 'fri': 'Friday', 'friday': 'Friday',
    'sat': 'Saturday', 'saturday': 'Saturday', 'sun': 'Sunday', 'sunday': 'Sunday',
}
PERIOD_HEADER = re.compile(r'^(?:period\s*|p\s*)?(\d{1,2})$', re.I)
DAY_HEADERS = {'day', 'oday', 'o day', 'weekday', 'week day'}
TIMETABLE_CELL = re.compile(
    r'^(?P<code>(?=[A-Z0-9._-]*\d)[A-Z0-9._-]{2,30}?)\s*-\s*(?P<type>[LTPS])\s*-\s*'
    r'(?P<section>.+?)\s*-\s*Room\s*No\s*-\s*(?P<room>.+)$', re.I,
)
CLASS_START = re.compile(r'(?<!\S)(?=[A-Z0-9._-]*\d)[A-Z0-9._-]{2,30}?\s*-\s*[LTPS]\s*-', re.I)


def timetable_columns(row: list[str]) -> tuple[int, dict[int, int]] | None:
    headings = [normalized(value) for value in row]
    days = [column for column, value in enumerate(headings) if value in DAY_HEADERS]
    numbers = [(int(match[1]), column) for column, value in enumerate(headings)
               if (match := PERIOD_HEADER.fullmatch(value)) and 1 <= int(match[1]) <= 24]
    if len(days) == 1 and len(numbers) >= 2 and len(dict(numbers)) == len(numbers):
        return days[0], dict(numbers)
    return None


def parse_timetable(
    html: str,
    academic_year: str,
    semester: str,
    *,
    course_names: dict[str, str] | None = None,
) -> TimetableData | None:
    teaching_periods: dict[tuple[str, str, str, str, str], set[int]] = {}
    periods = set()
    for table in html_tables(html, preserve_lines=True):
        header = next(((index, columns) for index, row in enumerate(table)
                       if (columns := timetable_columns(row))), None)
        if header is None:
            continue
        header_index, (day_column, period_columns) = header
        periods.update(period_columns)
        for row in table[header_index + 1:]:
            day_key = normalized(row[day_column]) if day_column < len(row) else ''
            day = DAY_NAMES.get(day_key)
            if day is None:
                continue
            for period, column in period_columns.items():
                if column >= len(row):
                    continue
                cell = ' '.join(row[column].split())
                if not cell or re.fullmatch(r'[-–—\s]+', cell):
                    continue
                starts = [match.start() for match in CLASS_START.finditer(cell)]
                if not starts or starts[0] != 0:
                    raise ValueError('ERP returned an unrecognized timetable entry.')
                for start, end in zip(starts, [*starts[1:], len(cell)]):
                    match = TIMETABLE_CELL.fullmatch(cell[start:end].strip())
                    if match is None:
                        raise ValueError('ERP returned an unrecognized timetable entry.')
                    identity = (day, match['code'].upper(), match['type'].upper(),
                                match['section'].strip(), match['room'].strip())
                    teaching_periods.setdefault(identity, set()).add(period)
    if not periods:
        return None

    names = {normalized(code): name for code, name in (course_names or {}).items()}
    day_order = {day: index for index, day in enumerate(dict.fromkeys(DAY_NAMES.values()))}
    entries: list[TimetableEntry] = []
    for (day, code, class_type, section, room), slots in teaching_periods.items():
        previous = None
        for period in sorted(slots):
            if previous and previous.end_period + 1 == period:
                previous.end_period = period
                previous.period_count += 1
                continue
            previous = TimetableEntry(
                day=day, course_code=code, course_name=names.get(normalized(code)), class_type=class_type,
                section=section, room=room, start_period=period, end_period=period, period_count=1,
            )
            entries.append(previous)
    entries.sort(key=lambda entry: (day_order[entry.day], entry.start_period, entry.course_code))
    return TimetableData(
        academic_year=academic_year, semester=semester, entries=entries, periods=sorted(periods),
        warnings=['Official period timings were not verified; classes are shown by period number.'],
    )


def columns(row: list[str], aliases: dict[str, tuple[str, ...]]) -> dict[str, int]:
    headings = [normalized(value) for value in row]
    result = {}
    for key, names in aliases.items():
        matches = [i for i, value in enumerate(headings) if value in names]
        if len(matches) == 1:
            result[key] = matches[0]
    return result


def value_at(row: list[str], indices: dict[str, int], key: str) -> str:
    index = indices.get(key, len(row))
    return row[index].strip() if index < len(row) else ''


def decimal_text(value: str) -> str | None:
    match = re.fullmatch(r'(\d{1,9}(?:\.\d{1,8})?)\s*(?:%|m|marks?)?', value.strip(), re.I)
    return match[1] if match else None


def needs_evaluation_plan(course: AcademicCourse) -> bool:
    scores: dict[str, list[Mark]] = {}
    for mark in course.marks:
        if mark.assessment_name:
            scores.setdefault(normalized(mark.assessment_name), []).append(mark)
    names = {normalized(name) for name in course.assessments} | scores.keys()
    if not names:
        return True
    for name in names:
        if not scores.get(name):
            return True
        for mark in scores[name]:
            if decimal_text(mark.weightage or '') is None:
                return True
            raw = decimal_text(mark.obtained_marks or '')
            weighted = decimal_text(mark.weighted_marks or '')
            maximum = decimal_text(mark.maximum_marks or '')
            if raw is not None and weighted is None and (maximum is None or Decimal(maximum) == 0):
                return True
    return False


def scope(label: str) -> str | None:
    key = normalized(label)
    if re.search(r'\b(?:external|end sem(?:ester)?|semester end)\b', key):
        return 'external'
    if re.search(r'\b(?:internal|in sem(?:ester)?|semester in|formative|continuous evaluation)\b', key):
        return 'internal'
    return None


def assessment_type(label: str) -> str | None:
    key = normalized(label)
    types = {name for name in ('formative', 'summative') if name in key.split()}
    return next(iter(types)).title() if len(types) == 1 else None


PLAN_COLUMNS = {
    'name': ('assessment', 'assessment component', 'evaluation component', 'component', 'assessment name'),
    'kind': ('evaluation type', 'assessment type', 'type', 'evaluation category'),
    'scope': ('scope', 'evaluation scope', 'assessment scope', 'internal external'),
    'maximum': ('max marks', 'maximum marks', 'maximum raw marks', 'raw max marks'),
    'weight': ('weightage', 'weightage marks', 'weightage percentage', 'component weightage', 'weight'),
    'rule': ('rule', 'calculation', 'calculation rule', 'evaluation rule', 'scoring rule', 'remarks'),
}
EMBEDDED_RULE = re.compile(
    r'\b(?:best(?:\s+\d+)?\s+of|average\s+of|higher\s+score|lower\s+score|'
    r'scaled\s+to|capped\s+at|either\s+(?:question\s+|q\s*)?\d|alternative\s+questions?)\b', re.I,
)
SECTION_TOTAL = re.compile(r'\btotal\s*[:=]\s*(\d{1,9}(?:\.\d{1,8})?)\s*%', re.I)
LABELED_EVALUATION_SECTION = re.compile(r'^(?:in|end)[ -]semester\s+(?:formative|summative)\s+evaluation\b', re.I)


def parse_plan(tables: Iterable[list[list[str]]], source: str, note_text: str = '') -> EvaluationPlan | None:
    components: list[AssessmentPlan] = []
    totals: dict[str, set[str]] = {'internal': set(), 'external': set()}
    uncertain = False
    uses_external_rows = False
    all_scopes_known = True
    external_weights = []
    section_totals: dict[str, Decimal] = {}
    section_weights: dict[str, list[str | None]] = {}
    identity: dict[str, set[str]] = {'code': set(), 'name': set()}
    for table in tables:
        indices = {}
        labeled_metrics_only = False
        current_type = ''
        current_name = ''
        for row in table:
            for index, label in enumerate(row[:-1]):
                key = normalized(label)
                following = row[index + 1].strip().lstrip(':').strip()
                if key == 'course code' and re.fullmatch(r'(?=.*\d)[A-Za-z0-9_.-]{2,30}', following):
                    identity['code'].add(following)
                if key in {'course name', 'course title'} and following:
                    identity['name'].add(following[:200])
            possible = columns(row, PLAN_COLUMNS)
            merged = [i for i, cell in enumerate(row) if normalized(cell) == 'weightage marks']
            if len(merged) > 1 and merged == list(range(merged[0], merged[0] + len(merged))) and 'weight' not in possible:
                possible['weight'] = merged[0]
            if 'name' in possible and 'weight' in possible and (possible.keys() & {'kind', 'scope', 'maximum'}):
                indices = possible
                labeled_metrics_only = False
                current_type = current_name = ''
                continue
            # The ERP's HTML handout can continue the internal plan in a different
            # table from the printed headings. These rows label each metric explicitly.
            labeled_metric = (
                len(row) >= 4 and bool(LABELED_EVALUATION_SECTION.search(row[0]))
                and bool(SECTION_TOTAL.search(row[0])) and normalized(row[2]) in {'weightage', 'max marks'}
                and decimal_text(row[3]) is not None
            )
            if not indices and labeled_metric:
                indices = {'kind': 0, 'name': 1, 'weight': 2}
                labeled_metrics_only = True
            if not indices:
                continue
            if labeled_metrics_only and not labeled_metric:
                continue
            named = value_at(row, indices, 'name')
            current_type = value_at(row, indices, 'kind') or current_type
            kind = current_type
            raw_weight = value_at(row, indices, 'weight')
            maximum = decimal_text(value_at(row, indices, 'maximum'))
            weight = decimal_text(raw_weight)
            name = named or (current_name if normalized(raw_weight) == 'max marks' else '')
            if not name or name == '—':
                continue
            current_name = name
            group = scope(value_at(row, indices, 'scope')) or scope(kind) or scope(name)
            # The university's template can put two metric labels in the same column.
            if 'maximum' not in indices and raw_weight and weight is None:
                cells_after_weight = row[indices['weight'] + 1:indices['weight'] + 2]
                if normalized(raw_weight) == 'weightage' and cells_after_weight:
                    weight = decimal_text(cells_after_weight[0])
                elif normalized(raw_weight) == 'max marks' and cells_after_weight:
                    maximum = decimal_text(cells_after_weight[0])
                    previous = components[-1] if components else None
                    if maximum and previous and normalized(previous.name) == normalized(name):
                        previous.maximum_marks = maximum
                    continue
            if re.search(r'\b(?:total|subtotal)\b', normalized(name)):
                if group and weight and not re.search(r'\b(?:formative|summative|subtotal)\b', normalized(name)):
                    totals[group].add(weight)
                continue
            if group and (declared := SECTION_TOTAL.search(kind)):
                section = normalized(kind)
                section_totals[section] = Decimal(declared[1])
                section_weights.setdefault(section, []).append(weight)
            if group == 'external':
                uses_external_rows = True
                external_weights.append(weight)
                continue
            all_scopes_known &= group == 'internal'
            rule = value_at(row, indices, 'rule') or (name if EMBEDDED_RULE.search(name) else None)
            if rule and normalized(rule) in {'proportional', 'proportional weighting', 'standard proportional'}:
                rule = None
            components.append(AssessmentPlan(name=name, evaluation_type=assessment_type(kind),
                                             weightage=weight, maximum_marks=maximum, rule=rule))
            uncertain |= weight is None

    if not components or len({normalized(code) for code in identity['code']}) > 1:
        return None
    names = {normalized(component.name) for component in components}
    known_rules = {normalized(component.rule) for component in components if component.rule}
    notes = list(dict.fromkeys(line.strip()[:350] for line in note_text.splitlines()
                              if EMBEDDED_RULE.search(line) and normalized(line) not in known_rules))
    general_rule = None
    for note in notes:
        rule = re.split(r'\s*[:=]\s*', note, maxsplit=1)
        named = next((component for component in components
                      if normalized(rule[0]) == normalized(component.name)), None)
        if named and len(rule) == 2:
            named.rule = named.rule or rule[1]
        else:
            general_rule = ' / '.join(filter(None, (general_rule, note)))
    sections_match = all(
        all(weight is not None for weight in section_weights[section])
        and sum(Decimal(weight) for weight in section_weights[section]) == total
        for section, total in section_totals.items()
    )
    groups_cover_course = not section_totals or sum(section_totals.values()) == 100
    complete = (all_scopes_known and not uncertain and len(names) == len(components) and sections_match
                and len(totals['internal']) <= 1 and (bool(totals['internal']) or (uses_external_rows and groups_cover_course)))
    internal_weightage = next(iter(totals['internal'])) if len(totals['internal']) == 1 else None
    if complete and internal_weightage is None:
        internal_weightage = format(sum(Decimal(component.weightage) for component in components), 'f')
    return EvaluationPlan(source=source, components=components, rule=general_rule,
                          course_code=next(iter(identity['code']), None),
                          course_name=next(iter(identity['name'])) if len(identity['name']) == 1 else None,
                          complete=complete, internal_weightage=internal_weightage,
                          external_weightage=(next(iter(totals['external'])) if len(totals['external']) == 1 else
                                              format(sum(Decimal(weight) for weight in external_weights), 'f')
                                              if not totals['external'] and external_weights and all(external_weights) else None))


def html_plan(html: str) -> EvaluationPlan | None:
    soup = BeautifulSoup(html, 'html.parser')
    for element in soup.select('script, style, [hidden]'):
        element.decompose()
    return parse_plan(html_tables(str(soup)), 'ERP handout · HTML', soup.get_text('\n', strip=True))


def pdf_plan(data: bytes) -> EvaluationPlan | None:
    import pdfplumber

    with pdfplumber.open(BytesIO(data)) as document:
        if len(document.pages) > 50:
            return None
        tables = []
        notes = []
        for page in document.pages:
            tables.extend([[' '.join((cell or '').split()) for cell in row] for row in table] for table in page.extract_tables())
            notes.append(page.extract_text() or '')
        return parse_plan(tables, 'ERP handout · PDF', '\n'.join(notes))


PERIOD_COLUMNS = {'year': ('academic year', 'acad year', 'academic session'), 'semester': ('semester', 'sem')}
COURSE_COLUMNS = {
    'code': ('course code', 'coursecode', 'subject code'),
    'course': ('course name', 'course title', 'course description', 'course desc', 'coursedesc', 'subject name'),
}
ATTENDANCE_COLUMNS = {
    'component': ('component', 'course component', 'class type', 'session type', 'component type', 'ltps', 'l t p s'),
    'section': ('section', 'class section'),
    'conducted': ('conducted', 'conducted classes', 'classes conducted', 'total conducted', 'total classes', 'held classes', 'held'),
    'attended': ('attended', 'attended classes', 'classes attended', 'total attended', 'present', 'present classes'),
    'absent': ('absent', 'absent classes', 'classes absent', 'total absent', 'missed classes'),
    'tcbr': ('tcbr',),
    'erp_year': ('year',),
    'from_date': ('fr date', 'from date'),
    'reported_percentage': ('attendance', 'attendance percentage', 'attendance percent', 'percentage', 'attendance %'),
    'remaining': ('remaining classes', 'classes remaining', 'remaining scheduled classes'),
}
ATTENDANCE_TYPES = {'l': 'Lecture', 'lecture': 'Lecture', 't': 'Tutorial', 'tutorial': 'Tutorial',
                    'p': 'Practical', 'practical': 'Practical', 'lab': 'Practical', 's': 'Skill', 'skill': 'Skill',
                    'total': 'Total', 'overall': 'Total', 'course total': 'Total'}
HANDOUT_LABEL = re.compile(r'\b(?:hand[ -]?out|evaluation plan)\b', re.I)


def matches_period(row: list[str], indices: dict[str, int], year: str, semester: str, filtered: bool) -> bool:
    if 'year' in indices and normalized(value_at(row, indices, 'year')) != normalized(year):
        return False
    if 'semester' in indices and semester_key(value_at(row, indices, 'semester')) != semester_key(semester):
        return False
    return filtered or {'year', 'semester'} <= indices.keys()


def student_column(row: list[str]) -> bool:
    prefixes = {'student', 'student id', 'student name', 'student code', 'roll no', 'roll number',
                'registration number', 'registration no', 'student number', 'register number', 'register no'}
    return bool(prefixes.intersection(normalized(cell) for cell in row))


def registered_courses(html: str, year: str, semester: str, filtered: bool) -> list[AcademicCourse] | None:
    courses: dict[str, AcademicCourse] = {}
    verified = False
    for table in html_tables(html):
        if any(student_column(row) for row in table[:4]):
            continue
        header = {}
        for row in table:
            found = columns(row, {**COURSE_COLUMNS, **PERIOD_COLUMNS})
            if {'code', 'course'} <= found.keys():
                header = found
                verified |= filtered or {'year', 'semester'} <= found.keys()
                continue
            code = value_at(row, header, 'code')
            name = value_at(row, header, 'course')
            if code and name and code != name and matches_period(row, header, year, semester, filtered):
                courses.setdefault(normalized(code), AcademicCourse(code=code, name=name))
    return list(courses.values()) if verified else None


def handout_links(html: str, year: str, semester: str, filtered: bool) -> dict[str, set[str]]:
    result: dict[str, set[str]] = {}
    for table in BeautifulSoup(html, 'html.parser').select('table'):
        indices = {}
        for row in table.find_all('tr'):
            if row.find_parent('table') is not table:
                continue
            cells = row.find_all(['td', 'th'], recursive=False)
            values = [text(cell) for cell in cells]
            found = columns(values, {**COURSE_COLUMNS, **PERIOD_COLUMNS, 'document': (
                'handout', 'hand out', 'course handout', 'course hand out', 'evaluation plan', 'view handout',
            )})
            if 'code' in found:
                indices = found
                continue
            if not indices or any(cell.has_attr('rowspan') or cell.has_attr('colspan') for cell in cells):
                continue
            code = value_at(values, indices, 'code')
            if not code or not matches_period(values, indices, year, semester, filtered):
                continue
            for link in row.select('a[href]'):
                if HANDOUT_LABEL.search(f'{text(link)} {link.get("title", "")} {link.get("aria-label", "")}'):
                    result.setdefault(normalized(code), set()).add(link['href'])
            document = indices.get('document')
            if document is not None and document < len(cells):
                for link in cells[document].select('a[href]'):
                    result.setdefault(normalized(code), set()).add(link['href'])
    return result


def count(value: str) -> int | None:
    return int(value) if re.fullmatch(r'\d{1,8}', value) else None


def attendance_record(row: list[str], course: dict[str, int], metrics: dict[str, int], component: str,
                      year: str, semester: str) -> AttendanceRecord | None:
    code = value_at(row, course, 'code')
    if not code:
        return None
    values = {key: count(value_at(row, metrics, key)) for key in ('conducted', 'attended', 'absent', 'tcbr', 'remaining')}
    percent = decimal_text(value_at(row, metrics, 'reported_percentage'))
    if all(value is None for value in values.values()) and percent is None and component not in {'Lecture', 'Tutorial', 'Practical', 'Skill'}:
        return None
    return AttendanceRecord(course_code=code, course_name=value_at(row, course, 'course') or None,
                            component=component, section=value_at(row, metrics, 'section') or value_at(row, course, 'section') or None,
                            academic_year=year, semester=semester, erp_year=value_at(row, course, 'erp_year') or None,
                            erp_semester=value_at(row, course, 'semester') or None,
                            from_date=value_at(row, course, 'from_date') or None, reported_percentage=percent, **values)


def attendance_period_matches(row: list[str], header: dict[str, int], year: str, semester: str, filtered: bool) -> bool:
    # The register also has a "Year" column, which may be the program year.
    # Explicit academic-year headings and recognizable year ranges must match the Search selection.
    if not filtered:
        return matches_period(row, header, year, semester, False)
    record_year = value_at(row, header, 'year') or value_at(row, header, 'erp_year')
    selected_year = normalized(year)
    if record_year and ('year' in header or re.search(r'\b(?:19|20)\d{2}\b', record_year)):
        actual_year = normalized(record_year)
        if actual_year != selected_year and not selected_year.startswith(actual_year + ' '):
            return False
    actual_semester = semester_key(value_at(row, header, 'semester'))
    selected_semester = semester_key(semester)
    return not actual_semester or actual_semester == selected_semester or (
        actual_semester.isdecimal() != selected_semester.isdecimal()
    )


def parse_attendance(html: str, year: str, semester: str, filtered: bool) -> list[AttendanceRecord] | None:
    records: dict[tuple, AttendanceRecord] = {}
    verified = False
    for table in html_tables(html):
        header, groups = {}, {}
        for index, row in enumerate(table):
            if student_column(row):
                # Student-level reports are not the signed-in student's per-course summary.
                break
            found = columns(row, {**COURSE_COLUMNS, **PERIOD_COLUMNS, **ATTENDANCE_COLUMNS})
            if 'code' in found:
                group_headers = table[index - 1] if index else []
                wide: dict[str, dict[str, int]] = {}
                for col, cell in enumerate(row if 'component' not in found else []):
                    label = normalized(cell)
                    prefix, _, rest = label.partition(' ')
                    kind = ATTENDANCE_TYPES.get(prefix) if prefix not in {'total', 'overall'} else None
                    if not (kind and rest):
                        kind = ATTENDANCE_TYPES.get(normalized(group_headers[col])) if col < len(group_headers) else None
                        rest = label
                    if kind:
                        for metric, aliases in ATTENDANCE_COLUMNS.items():
                            if rest in aliases:
                                wide.setdefault(kind, {})[metric] = col
                if wide or ('attended' in found and 'conducted' in found) or ('reported_percentage' in found and 'component' in found):
                    header, groups = found, wide
                    verified |= filtered or {'year', 'semester'} <= found.keys()
                continue
            if not header or not attendance_period_matches(row, header, year, semester, filtered):
                continue
            component = normalized(value_at(row, header, 'component'))
            entries = groups or {ATTENDANCE_TYPES.get(component, component.title() or 'Total'): header}
            for kind, metrics in entries.items():
                record = attendance_record(row, header, metrics, kind, year, semester)
                if record:
                    key = (normalized(record.course_code), kind, record.section, record.from_date, record.erp_year, record.erp_semester)
                    if key in records and records[key] != record:
                        raise ValueError('ERP attendance has conflicting rows for the same course, component, and section.')
                    records[key] = record
    return list(records.values()) if verified else None
