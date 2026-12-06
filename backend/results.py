import re
from dataclasses import dataclass

from bs4 import BeautifulSoup, Tag

from .models import ErpError, Mark


NO_RECORDS = re.compile(
    r'^(?:no (?:matching |internal marks |internal )?(?:records?|results?|data|marks)'
    r'(?: (?:are )?(?:found|available|to display|in table|uploaded))?|nothing to display)[.!]?$',
    re.I,
)

MAXIMUM = ('max marks', 'maximum marks', 'maximum score', 'max score')
OBTAINED = ('total marks', 'obtained marks', 'marks obtained', 'marks scored', 'marks secured', 'obtained score')
COURSE_CODE = ('coursecode', 'course code')
COURSE_NAME = ('coursedesc', 'course desc', 'course description', 'course name', 'course title')
WEIGHTED = ('weighted marks', 'weighted score')
WEIGHTAGE = ('weight', 'weightage', 'weight percentage', 'weightage percentage', 'component weight',
             'component weightage', 'maximum weightage', 'max weighted marks')
STATUS = ('status', 'marks status', 'assessment status', 'result status')
REMARK_STATUS = re.compile(
    r'^(?:absent|withheld|unavailable|incomplete|pending|present|uploaded|published|not (?:available|uploaded|entered|published|evaluated)'
    r'|yet to be (?:uploaded|entered|published))[.!]?$', re.I,
)
DETAIL_FIELDS = (
    *MAXIMUM, *OBTAINED, *COURSE_CODE, *COURSE_NAME, *WEIGHTED, *WEIGHTAGE, *STATUS,
    'remarks', 'serial number', 'serial no', 's no', 'sno', 'sl no', 'student id',
)
QUESTION_COLUMN = re.compile(r'^(?:\d+ ?[a-z]?|q ?\d+ ?[a-z]?|question ?\d+ ?[a-z]?|co ?\d+ ?[a-z]?)$', re.I)


@dataclass(frozen=True)
class Course:
    row: int
    code: str
    name: str | None
    assessments: tuple[str, ...]


def text(cell: Tag) -> str:
    return ' '.join(cell.stripped_strings)


def normalized(value: str) -> str:
    return ' '.join(re.findall(r'[^\W_]+', value.casefold()))


def semester_key(value: str) -> str:
    return ' '.join(word for word in normalized(value).split() if word not in {'semester', 'sem'})


def parse_courses(html: str, academic_year: str, semester: str) -> list[Course]:
    table = BeautifulSoup(html, 'html.parser').find('table')
    if table is None:
        raise ErpError(502, 'ERP did not return a course results table.')
    rows = table.find_all('tr')
    if not rows:
        return []
    headers = {normalized(text(cell)): index for index, cell in enumerate(rows[0].find_all('th', recursive=False))}
    expected = {'academic year', 'semester', 'course code', 'course name', 'evaluation components'}
    if not expected <= headers.keys():
        raise ErpError(502, 'The ERP course results layout changed.')

    courses = []
    for index, row in enumerate(rows[1:], start=1):
        cells = row.find_all('td', recursive=False)
        if len(cells) == 1 and NO_RECORDS.fullmatch(text(cells[0])):
            continue
        if len(cells) <= max(headers[name] for name in expected):
            raise ErpError(502, 'ERP returned an incomplete course row.')
        if (normalized(text(cells[headers['academic year']])) != normalized(academic_year)
                or semester_key(text(cells[headers['semester']])) != semester_key(semester)):
            raise ErpError(502, 'The ERP results show a different academic year or semester.')
        assessment_cell = cells[headers['evaluation components']]
        assessments = tuple(text(link) for link in assessment_cell.select('a.crudjax3'))
        if not assessments and text(assessment_cell) and not NO_RECORDS.fullmatch(text(assessment_cell)):
            raise ErpError(502, 'ERP returned an unrecognized evaluation component.')
        code = text(cells[headers['course code']])
        if not code or any(not assessment for assessment in assessments):
            raise ErpError(502, 'ERP returned an incomplete evaluation component.')
        courses.append(Course(index, code, text(cells[headers['course name']]) or None, assessments))
    return courses


def parse_detail(html: str, course: Course, assessment: str) -> list[Mark] | None:
    """Read only displayed mark fields from a component dialog."""
    table = BeautifulSoup(html, 'html.parser').find('table')
    if table is None:
        return None
    rows = table.find_all('tr')
    if not rows:
        return None
    header_cells = rows[0].find_all('th', recursive=False)
    headings = [normalized(text(cell)) for cell in header_cells]
    def column(names: tuple[str, ...]) -> int | None:
        matching = [index for index, heading in enumerate(headings) if heading in names]
        return matching[0] if len(matching) == 1 else None

    maximum = column(MAXIMUM)
    obtained = column(('total marks',))
    if obtained is None:
        obtained = column(OBTAINED[1:])
    weighted = column(WEIGHTED)
    weightage = column(WEIGHTAGE)
    course_code = column(COURSE_CODE)
    course_name = column(COURSE_NAME)
    status = column(STATUS)
    remarks = column(('remarks',))
    metadata = {normalized(name) for name in DETAIL_FIELDS}
    question_columns = {
        index: text(header_cells[index])
        for index, heading in enumerate(headings)
        if heading not in metadata and QUESTION_COLUMN.fullmatch(heading)
    }
    if obtained is None and weighted is None and (maximum is None or weightage is None) and not question_columns:
        return None
    marks = []
    for row in rows[1:]:
        cells = row.find_all('td', recursive=False)
        if len(cells) == 1 and NO_RECORDS.fullmatch(text(cells[0])):
            continue
        if len(cells) != len(headings):
            raise ErpError(502, 'ERP returned an incomplete marks row.')
        if course_code is not None and normalized(text(cells[course_code])) != normalized(course.code):
            raise ErpError(502, 'The evaluation details show a different course.')

        def value(index: int | None) -> str | None:
            cell = text(cells[index]) if index is not None else ''
            return cell if cell not in {'', '-', '–', '—', '--'} else None

        mark_status = value(status)
        if mark_status is None and (remark := value(remarks)) and REMARK_STATUS.fullmatch(remark):
            mark_status = remark
        marks.append(Mark(
            course_code=course.code, course_name=value(course_name) or course.name, assessment_name=assessment,
            maximum_marks=value(maximum), obtained_marks=value(obtained), weightage=value(weightage),
            weighted_marks=value(weighted), status=mark_status,
            question_marks={name: value(index) for index, name in question_columns.items()},
        ))
    return marks
