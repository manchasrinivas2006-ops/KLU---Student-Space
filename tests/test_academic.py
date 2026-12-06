import unittest
from hashlib import sha256
from pathlib import Path
from time import monotonic
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
from bs4 import BeautifulSoup
from playwright.async_api import Error as BrowserError, async_playwright

from backend.academic import apply_timetable_configuration, handout_links, html_plan, parse_attendance, parse_timetable, pdf_plan, registered_courses
from backend.browser import BrowserAdapter, PROFILE_URL, REPORT_ROUTES, erp_route
from backend.main import create_app
from backend.models import ErpError, Mark, Search
from backend.results import Course, parse_detail
from backend.student_profile import academic_profile

FIXTURES = Path(__file__).with_name('fixtures')


class MarksCacheTests(unittest.IsolatedAsyncioTestCase):
    async def test_filter_and_marks_stages_emit_duration_only_logs(self):
        adapter = BrowserAdapter()
        adapter.internals_form = AsyncMock(return_value=(None, object(), object(), None))
        adapter.options = AsyncMock(side_effect=[
            ([], ''), ([], ''),
        ])
        with self.assertLogs('klu.performance', level='INFO') as captured:
            await adapter.filters()
        self.assertRegex('\n'.join(captured.output),
                         r'KLU_PERF stage=year_semester_options_load duration_ms=\d+\.\d')

        adapter.require_session = AsyncMock()
        adapter.read_internals = AsyncMock(return_value=([], [], {}, '2025-2026', 'Odd'))
        selection = Search(academic_year='2025-2026', semester='Odd')
        with self.assertLogs('klu.performance', level='INFO') as captured:
            await adapter.internals_dashboard(selection)
        self.assertRegex('\n'.join(captured.output), r'KLU_PERF stage=marks_fetch duration_ms=\d+\.\d')

    async def test_marks_cache_is_session_local_expires_and_refresh_bypasses_it(self):
        selection = Search(academic_year='2025-2026', semester='Odd')
        key = (selection.academic_year, selection.semester)
        cached_mark = Mark(course_code='TEST', obtained_marks='5')
        adapter = BrowserAdapter()
        adapter.cache_period = key
        adapter.marks_cache[key] = (monotonic() + 30, [cached_mark])
        adapter.require_session = AsyncMock()
        adapter.validate_cached_session = AsyncMock()
        adapter.read_internals = AsyncMock(return_value=([], [], {}, '', ''))

        result = await adapter.fetch(selection)

        self.assertEqual(result[0].obtained_marks, '5')
        adapter.read_internals.assert_not_awaited()
        result[0].obtained_marks = 'changed'
        self.assertEqual(adapter.marks_cache[key][1][0].obtained_marks, '5')

        other_session = BrowserAdapter()
        other_session.require_session = AsyncMock()
        other_session.validate_cached_session = AsyncMock()
        other_session.read_internals = AsyncMock(return_value=([], [], {}, '', ''))
        await other_session.fetch(selection)
        other_session.read_internals.assert_awaited_once()

        adapter.marks_cache[key] = (monotonic() - 1, [cached_mark])
        await adapter.fetch(selection)
        adapter.read_internals.assert_awaited_once()
        adapter.read_internals.reset_mock()

        await adapter.fetch(selection.model_copy(update={'refresh': True}))
        adapter.read_internals.assert_awaited_once()


class ErpReportFixtures(unittest.TestCase):
    def test_academic_timetable_oday_and_twenty_four_periods(self):
        data = parse_timetable((FIXTURES / 'erp_timetable.html').read_text(encoding='utf-8'), '2025-2026', 'Odd')
        self.assertEqual(data.periods, list(range(1, 25)))
        monday = [item for item in data.entries if item.day == 'Monday']
        self.assertEqual([(item.start_period, item.end_period) for item in monday], [(3, 4), (5, 5), (7, 7), (10, 11)])
        self.assertEqual(sum(item.period_count for item in monday), 6)
        self.assertEqual((data.entries[-1].start_period, data.entries[-1].room), (24, 'CAD LAB'))
        self.assertFalse(any(item.day == 'Thursday' for item in data.entries))

    def test_optional_campus_schedule_does_not_fill_in_missing_times(self):
        data = parse_timetable((FIXTURES / 'erp_timetable.html').read_text(encoding='utf-8'), '2025-2026', 'Odd')
        apply_timetable_configuration(data, {
            'source': 'Test fixture',
            'periods': {'3': ['09:20', '10:10'], '4': ['10:10', '11:00'], '24': ['24:00', '25:00']},
            'calendars': {'2025-2026 | Odd': {'starts_on': '2025-07-01', 'ends_on': '2025-11-30'}},
        })
        self.assertEqual((data.entries[0].start_time, data.entries[0].end_time), ('09:20', '11:00'))
        self.assertIsNone(data.entries[-1].start_time)
        self.assertFalse(data.timings_verified)
        self.assertEqual(data.calendar.ends_on.isoformat(), '2025-11-30')

    def test_attendance_register_preserves_components_and_official_percentage(self):
        records = parse_attendance((FIXTURES / 'erp_attendance.html').read_text(encoding='utf-8'), '2025-2026', 'Odd', True)
        self.assertEqual(len(records), 15)
        self.assertEqual([record.component for record in records[:4]], ['Lecture', 'Tutorial', 'Practical', 'Skill'])
        self.assertEqual((records[0].attended, records[0].conducted, records[0].absent), (24, 34, 10))
        self.assertEqual((records[0].tcbr, records[0].reported_percentage), (2, '71.60'))
        self.assertEqual((records[0].academic_year, records[0].semester, records[0].erp_year), ('2025-2026', 'Odd', '2'))
        self.assertEqual(records[4].conducted, 0)


class ReportBrowserTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.playwright = await async_playwright().start()
        self.addAsyncCleanup(self.playwright.stop)
        try:
            self.browser = await self.playwright.chromium.launch()
        except BrowserError as error:
            if "Executable doesn't exist" in str(error):
                self.skipTest('Playwright Chromium must be installed for browser regressions.')
            raise
        self.addAsyncCleanup(self.browser.close)
        self.adapter = BrowserAdapter()
        self.adapter.context = await self.browser.new_context()
        self.addAsyncCleanup(self.adapter.close)

    async def test_profile_opens_personal_information_and_caches_only_academic_metadata(self):
        visits = []

        async def site(route):
            if route.request.url == PROFILE_URL:
                visits.append('profile')
                body = '''<table><tr><td>Regulation</td><td>R24</td></tr></table>
                  <button onclick="document.querySelector('#personal').hidden=false">Personal Information</button>
                  <table id="personal" hidden><tr><td>Current Department :</td><td>1106 - KLVZA - CSE-4</td></tr>
                  <tr><td>Campus</td><td>KLVZA</td></tr><tr><td>Address</td><td>private-fixture</td></tr></table>'''
            else:
                body = f'<nav><a href="{PROFILE_URL}">View Your Profile</a></nav>'
            await route.fulfill(content_type='text/html; charset=utf-8', body=body)

        await self.adapter.context.route('**/*', site)
        page = await self.adapter.context.new_page()
        await page.goto('https://newerp.kluniversity.in/')
        self.adapter.track_page(page)
        self.adapter.authenticated = True
        result = await self.adapter.profile()
        self.assertEqual(result.model_dump(), {'department': 'CSE-4', 'campus': 'KLVZA', 'regulation': 'R24'})
        result.department = 'altered'
        self.assertEqual((await self.adapter.profile()).department, 'CSE-4')
        self.assertEqual(visits, ['profile'])
        await self.adapter.close()
        self.assertIsNone(self.adapter.profile_cache)


    async def test_profiles_and_attendance_remain_isolated_between_api_sessions(self):
        from backend.main import SESSION_COOKIE
        from backend.models import SessionStatus
        from backend.sessions import Sessions
        from backend.academic import AttendanceRecord

        class Adapter:
            def __init__(self, department, attended):
                self.metadata = academic_profile({'department': [f'KLVZA - {department}']})
                self.records = [AttendanceRecord(course_code='EX100', component='Lecture', attended=attended)]

            async def status(self):
                return SessionStatus(state='authenticated', message='Fixture session.')

            async def profile(self):
                return self.metadata

            async def attendance(self, selection):
                return self.records

            async def close(self):
                self.metadata = None
                self.records.clear()

        accounts = iter((Adapter('CSE-1', 5), Adapter('CSE-4', 7)))
        app = create_app()
        app.state.sessions = Sessions(lambda: next(accounts), idle=100, lifetime=300)
        headers = {'X-KL-ERP-Local': '1'}
        transport = httpx.ASGITransport(app=app)
        async with (httpx.AsyncClient(transport=transport, base_url='http://127.0.0.1', headers=headers) as a,
                    httpx.AsyncClient(transport=transport, base_url='http://127.0.0.1', headers=headers) as b):
            first_key = app.state.sessions.create()
            a.cookies.set(SESSION_COOKIE, first_key)
            b.cookies.set(SESSION_COOKIE, app.state.sessions.create())
            period = {'academic_year': '2025-2026', 'semester': 'Odd'}
            self.assertEqual((await a.get('/api/profile')).json()['department'], 'CSE-1')
            self.assertEqual((await b.get('/api/profile')).json()['department'], 'CSE-4')
            self.assertEqual((await a.post('/api/attendance', json=period)).json()[0]['attended'], 5)
            self.assertEqual((await b.post('/api/attendance', json=period)).json()[0]['attended'], 7)
            first = app.state.sessions.entries.get(sha256(first_key.encode()).digest())
            self.assertIsNotNone(first)
            self.assertTrue(first_key not in app.state.sessions.entries)
            first.activity -= app.state.sessions.idle + 1
            self.assertEqual((await a.get('/api/profile')).status_code, 401)
            self.assertIsNone(first.adapter.metadata)
            self.assertEqual(first.adapter.records, [])
            self.assertEqual((await b.get('/api/profile')).status_code, 200)
        await app.state.sessions.close()

    async def test_student_timetable_navigates_from_search_to_oday_grid(self):
        submitted = []

        async def site(route):
            name = erp_route(route.request.url)
            if name == 'fixture-timetable-results':
                submitted.append(route.request.url)
                await route.fulfill(content_type='text/html', body=(FIXTURES / 'erp_timetable.html').read_text(encoding='utf-8'))
            else:
                await route.fulfill(content_type='text/html', body='''<form action="/index.php" method="get">
                  <input type="hidden" name="r" value="fixture-timetable-results">
                  <label>Academic Year <select name="year">
                    <option value="actual-year">2025-2026</option><option selected value="other-year">2024-2025</option>
                  </select></label>
                  <label>Semester <select name="semester">
                    <option value="actual-odd">Odd Sem</option><option selected value="other-sem">Even Sem</option>
                  </select></label>
                  <button type="submit">Search</button></form>''')

        await self.adapter.context.route('**/*', site)
        html, _, has_grid = await self.adapter.academic_report(REPORT_ROUTES['timetable'], 'timetable', '2025-2026', 'Odd')
        self.assertTrue(has_grid)
        self.assertEqual(len(submitted), 1)
        self.assertIn('year=actual-year', submitted[0])
        self.assertIn('semester=actual-odd', submitted[0])
        self.assertEqual(len(parse_timetable(html, '2025-2026', 'Odd').periods), 24)

    async def test_attendance_search_follows_pagination_and_ignores_notification_403(self):
        fixture = BeautifulSoup((FIXTURES / 'erp_attendance.html').read_text(encoding='utf-8'), 'html.parser')
        rows = fixture.select('tbody tr')
        tables = []
        for page_number in (1, 2):
            report = BeautifulSoup(str(fixture), 'html.parser')
            for row in report.select('tbody tr'):
                if (int(row.td.text) <= 9) != (page_number == 1):
                    row.decompose()
            self.assertEqual(len(report.select('tbody tr')), 9 if page_number == 1 else len(rows) - 9)
            if page_number == 1:
                report.select_one('.grid-view').append(BeautifulSoup(
                    '<ul class="pagination"><li class="next"><a href="?r=fixture-results&page=2">Next</a></li></ul>',
                    'html.parser',
                ))
            tables.append(str(report))
        seen = []

        async def site(route):
            url = route.request.url
            name = erp_route(url)
            if name.startswith('notifications/'):
                await route.fulfill(status=403)
            elif name == 'fixture-results':
                if 'page=2' in url:
                    seen.append(2)
                    await route.fulfill(content_type='text/html', body=tables[1])
                else:
                    seen.append(1)
                    self.assertIn('year=opaque-year', url)
                    self.assertIn('term=opaque-odd', url)
                    await route.fulfill(content_type='text/html', body=tables[0])
            else:
                await route.fulfill(content_type='text/html', body='''<form action="/index.php" method="get">
                  <input type="hidden" name="r" value="fixture-results">
                  <label>Academicyear <select name="year" onchange="document.querySelector('#semester').hidden=false;
                    fetch('/index.php?r=notifications/notification/unread-count')">
                    <option value="">Select year</option><option value="opaque-year">2025-2026</option>
                  </select></label>
                  <label id="semester" hidden>Semester <select name="term"><option value="opaque-odd">Odd Sem</option></select></label>
                  <button type="submit">Search</button></form>''')

        await self.adapter.context.route('**/*', site)
        html, _, has_grid = await self.adapter.academic_report(REPORT_ROUTES['attendance'], 'attendance', '2025-2026', 'Odd')
        self.assertTrue(has_grid)
        self.assertEqual(seen, [1, 2])
        self.assertEqual(len(parse_attendance(html, '2025-2026', 'Odd', True)), 15)

    async def test_evaluation_dialog_projects_question_and_co_columns_before_parsing(self):
        async def site(route):
            if route.request.url.endswith('/details'):
                body = '''<table><tr><th>Course Code</th><th>Max Marks</th><th>Total Marks</th>
                    <th>Weighted Marks</th><th>Weight</th><th>Q1A</th><th>CO 2</th><th>2</th></tr>
                    <tr><td>EX100</td><td>-1</td><td>A</td><td>A</td><td>-1</td><td>0</td><td>8</td><td>-2</td></tr></table>'''
            else:
                body = '<a class="crudjax3" href="/details">Quiz</a>'
            await route.fulfill(content_type='text/html', body=body)

        await self.adapter.context.route('**/*', site)
        page = await self.adapter.context.new_page()
        await page.goto('https://newerp.kluniversity.in/')
        mark, = await self.adapter.component_marks(page.get_by_text('Quiz'), Course(1, 'EX100', None, ('Quiz',)), 'Quiz')
        self.assertEqual((mark.obtained_marks, mark.maximum_marks, mark.weighted_marks), ('A', '-1', 'A'))
        self.assertEqual(mark.question_marks, {'q1a': '0', 'co 2': '8', '2': '-2'})

    async def test_report_login_redirect_expires_session_and_clears_private_caches(self):
        async def site(route):
            if erp_route(route.request.url) == 'site/login':
                await route.fulfill(content_type='text/html', body='<input id="loginFormPasswordID" type="password">')
            else:
                await route.fulfill(status=302, headers={'location': '/index.php?r=site%2Flogin'})

        await self.adapter.context.route('**/*', site)
        self.adapter.authenticated = True
        self.adapter.attendance_cache[('2025-2026', 'Odd')] = []
        self.adapter.plan_cache[('2025-2026', 'Odd', 'handout')] = None
        with self.assertRaises(ErpError) as caught:
            await self.adapter.academic_report(REPORT_ROUTES['attendance'], 'attendance', '2025-2026', 'Odd')
        self.assertEqual(caught.exception.status, 401)
        self.assertEqual((await self.adapter.status()).state, 'expired')
        self.assertEqual(self.adapter.attendance_cache, {})
        self.assertEqual(self.adapter.plan_cache, {})

class AcademicSources(unittest.TestCase):
    def test_department_suffix_is_used_instead_of_campus_or_department_prefix(self):
        departments = {
            'KLVZA - CSE-1': 'CSE-1',
            'klvza - cse - 2': 'CSE-2',
            ' KLVZA — CSE - 3 ': 'CSE-3',
            '1106 - KLVZA - CSE-4': 'CSE-4',
            '1 - KLVZA - Department of Computer Science and Engineering - 1': 'CSE-1',
            '4 - KLVZA - Department of Computer Science & Engineering - 2': 'CSE-2',
        }
        for value, expected in departments.items():
            with self.subTest(value=value):
                profile = academic_profile({'department': [value]})
                self.assertEqual((profile.department, profile.campus), (expected, 'KLVZA'))
        self.assertEqual(academic_profile({'department': ['1 - KLVZA - Mechanical Engineering']}).department, 'Mechanical Engineering')
        self.assertIsNone(academic_profile({'campus': ['KLVZA']}).department)

    def test_live_handout_split_metric_tables_match_published_internal_total(self):
        plan = html_plan('''
        <table><tr><td>Course Code</td><td>: EX100</td></tr></table>
        <table><tr><td>In Semester Formative Evaluation Total= 24 %</td>
          <td rowspan="2">Lab Exercises</td><td>Weightage</td><td>24</td><td></td></tr>
        <tr><td>In Semester Formative Evaluation Total= 24 %</td><td>Max Marks</td><td colspan="2">50</td></tr>
        <tr><td rowspan="2">In Semester Summative Evaluation Total= 36 %</td>
          <td rowspan="2">Midterm</td><td>Weightage</td><td>36</td><td></td></tr>
        <tr><td>Max Marks</td><td colspan="2">50</td></tr></table>
        <table><tr><th>Evaluation Type</th><th>Evaluation Component</th><th colspan="3">Weightage/Marks</th></tr>
        <tr><td rowspan="2">End Semester Summative Evaluation Total= 40 %</td><td rowspan="2">End Semester Exam</td>
          <td>Weightage</td><td>40</td><td></td></tr><tr><td>Max Marks</td><td colspan="2">100</td></tr></table>
        ''')
        self.assertTrue(plan.complete)
        self.assertEqual((plan.course_code, plan.internal_weightage, plan.external_weightage), ('EX100', '60', '40'))
        self.assertEqual([(part.name, part.maximum_marks, part.weightage) for part in plan.components],
                         [('Lab Exercises', '50', '24'), ('Midterm', '50', '36')])

    def test_klu_evaluation_plan_with_merged_cells(self):
        groups = [
            ('End Semester Summative', 40, [('Lab End Semester Exam', 16, 50), ('End Semester Exam', 24, 100)]),
            ('In Semester Formative', 30, [('MOOCs Review', 5, 40), ('Continuous Evaluation - Lab Exercise', 10, 50), ('ALM', 15, 40)]),
            ('In Semester Summative', 30, [('Lab In Semester Exam', 6, 50), ('Semester in Exam-II', 12, 50), ('Semester in Exam-I', 12, 50)]),
        ]

        def render(sections):
            rows = ['<tr><th>Evaluation Type</th><th>Evaluation Component</th><th colspan="2">Weightage/Marks</th>'
                    '<th>Assessment Dates</th><th>Duration (Minutes)</th><th>CO1</th></tr>']
            for label, subtotal, components in sections:
                heading = f'<td rowspan="{2 * len(components)}">{label}<br>Evaluation<br>Total= {subtotal} %</td>'
                for name, weightage, maximum in components:
                    rows.append(f'<tr>{heading}<td rowspan="2">{name}</td><td>Weightage</td><td>{weightage}</td>'
                                '<td rowspan="2"></td><td rowspan="2">100</td><td>0</td></tr>')
                    rows.append(f'<tr><td>Max Marks</td><td>{maximum}</td><td>0</td></tr>')
                    heading = ''
            return html_plan('<table>' + ''.join(rows) + '</table>')

        plan = render(groups)
        self.assertTrue(plan.complete)
        self.assertEqual((plan.internal_weightage, plan.external_weightage), ('60', '40'))
        expected = [component for _, _, components in groups[1:] for component in components]
        self.assertEqual([(component.name, int(component.weightage), int(component.maximum_marks))
                          for component in plan.components], expected)
        self.assertFalse(render(groups[:2]).complete)

    def test_html_plan_keeps_internal_scope_and_explicit_weights(self):
        plan = html_plan('''<table>
        <tr><td>Course Code</td><td>EX100</td></tr>
        <tr><th>Evaluation Component</th><th>Evaluation Type</th><th>Max Marks</th><th>Weightage</th></tr>
        <tr><td>Quiz</td><td>Formative</td><td>100</td><td>10</td></tr>
        <tr><td>In-Sem Exam</td><td>Internal Summative</td><td>50</td><td>14</td></tr>
        <tr><td>Total internal</td><td>Internal</td><td></td><td>24</td></tr>
        <tr><td>External examination</td><td>End semester</td><td>100</td><td>50</td></tr>
        </table>''')
        self.assertEqual(plan.course_code, 'EX100')
        self.assertEqual(plan.internal_weightage, '24')
        self.assertEqual(plan.external_weightage, '50')
        self.assertEqual([component.evaluation_type for component in plan.components], ['Formative', 'Summative'])
        self.assertTrue(plan.complete)

    def test_incomplete_plan_does_not_guess_a_weight(self):
        plan = html_plan('''<table><tr><th>Evaluation Component</th><th>Max Marks</th><th>Weightage</th></tr>
        <tr><td>Quiz</td><td>100</td><td></td></tr></table><p>Best of three quiz scores</p>''')
        self.assertFalse(plan.complete)
        self.assertIsNone(plan.components[0].weightage)
        self.assertIn('Best of three', plan.rule)

    def test_pdf_combined_column_keeps_published_maximum(self):
        page = MagicMock()
        page.extract_tables.return_value = [[['Evaluation Type', 'Evaluation Component', 'Weightage/Marks', None],
                                             ['In-Semester Summative', 'Quiz', 'Weightage', '10'],
                                             [None, None, 'Max Marks', '100M'],
                                             ['End-Semester Summative', 'External exam', 'Weightage', '50']]]
        page.extract_text.return_value = ''
        with patch('pdfplumber.open') as opened:
            opened.return_value.__enter__.return_value.pages = [page]
            plan = pdf_plan(b'%PDF-test')
        self.assertTrue(plan.complete)
        self.assertEqual(plan.components[0].maximum_marks, '100')
        self.assertEqual(plan.components[0].weightage, '10')

    def test_handout_links_require_a_verified_period(self):
        html = '''<table><tr><th>Course code</th><th>Academic year</th><th>Semester</th><th>Document</th></tr>
        <tr><td>EX100</td><td>2025–2026</td><td>Odd</td><td><a href="/correct">Course handout</a></td></tr>
        <tr><td>EX100</td><td>2024–2025</td><td>Odd</td><td><a href="/other">Course handout</a></td></tr></table>'''
        self.assertEqual(handout_links(html, '2025-2026', 'Odd', False), {'ex100': {'/correct'}})

    def test_registered_course_is_scoped_to_the_selected_period(self):
        html = '''<table><tr><th>Course Code</th><th>Course Name</th><th>Academic year</th><th>Semester</th></tr>
        <tr><td>EX100</td><td>Example</td><td>2025-2026</td><td>Odd</td></tr>
        <tr><td>EX200</td><td>Another course</td><td>2025-2026</td><td>Even</td></tr></table>'''
        self.assertEqual([row.code for row in registered_courses(html, '2025-2026', 'Odd', False)], ['EX100'])

    def test_wide_attendance_and_erp_total_are_separate(self):
        html = '''<table><thead><tr><th rowspan="2">Course Code</th><th colspan="2">Lecture</th>
          <th colspan="2">Tutorial</th><th>Total</th></tr>
          <tr><th>Conducted</th><th>Attended</th><th>Conducted</th><th>Attended</th><th>Attendance %</th></tr></thead>
          <tr><td>EX100</td><td>40</td><td>38</td><td>10</td><td>3</td><td>93.00%</td></tr></table>'''
        self.assertIsNone(parse_attendance(html, '2025-2026', 'Odd', False))
        lecture, tutorial, aggregate = parse_attendance(html, '2025-2026', 'Odd', True)
        self.assertEqual((lecture.component, lecture.attended, lecture.conducted), ('Lecture', 38, 40))
        self.assertEqual((tutorial.component, tutorial.attended, tutorial.conducted), ('Tutorial', 3, 10))
        self.assertEqual((aggregate.component, aggregate.reported_percentage, aggregate.conducted), ('Total', '93.00', None))

    def test_student_level_report_is_excluded(self):
        html = '''<table><tr><th>Student ID</th><th>Course Code</th><th>Attended</th><th>Conducted</th></tr>
        <tr><td>someone</td><td>EX100</td><td>8</td><td>10</td></tr></table>'''
        self.assertIsNone(parse_attendance(html, '2025-2026', 'Odd', True))

    def test_timetable_merges_only_identical_adjacent_periods_and_keeps_period_24(self):
        periods = ['Day'] + [f'Period {number}' for number in range(1, 25)]
        monday = ['Monday'] + ['—'] * 24
        monday[1] = '24CND3101-L - S-51 - RoomNo-C624B'
        monday[2] = monday[1]
        monday[4] = monday[1]
        monday[24] = '24CND3101-P - S-52 - RoomNo-Lab C 624'
        html = '<table><tr>' + ''.join(f'<th>{value}</th>' for value in periods) + '</tr><tr>' \
            + ''.join(f'<td>{value}</td>' for value in monday) + '</tr></table>'

        result = parse_timetable(html, '2025-2026', 'Odd', course_names={'24CND3101': 'Verified course'})

        self.assertFalse(result.timings_verified)
        self.assertEqual([(entry.day, entry.start_period, entry.end_period, entry.period_count)
                          for entry in result.entries], [('Monday', 1, 2, 2), ('Monday', 4, 4, 1),
                                                         ('Monday', 24, 24, 1)])
        self.assertEqual(result.entries[0].course_name, 'Verified course')
        self.assertEqual(result.entries[-1].room, 'Lab C 624')
        self.assertIsNone(result.entries[0].start_time)

    def test_timetable_preserves_multiline_entries_and_rejects_unverified_layouts(self):
        html = '''<table><tr><th>Day</th><th>1</th><th>2</th></tr>
        <tr><td>Tue</td><td>24CND3101-L - S-51 - RoomNo-C624B<br>
        24CND3102-T - S-52 - RoomNo-Room 4</td><td>—</td></tr></table>'''
        result = parse_timetable(html, '2025-2026', 'Odd')
        self.assertEqual([entry.course_code for entry in result.entries], ['24CND3101', '24CND3102'])
        self.assertEqual([entry.class_type for entry in result.entries], ['L', 'T'])
        self.assertIsNone(parse_timetable('<table><tr><th>Day</th><th>Course</th></tr></table>', '2025', 'Odd'))

    def test_marks_preserve_erp_raw_and_weighted_values(self):
        html = '''<table><tr><th>Course code</th><th>Max Marks</th><th>Total Marks</th>
          <th>Weighted Marks</th><th>Weightage</th><th>Status</th></tr>
          <tr><td>EX100</td><td>100</td><td>72</td><td>7.2</td><td>10</td><td>Uploaded</td></tr></table>'''
        mark, = parse_detail(html, Course(1, 'EX100', None, ('Quiz',)), 'Quiz')
        self.assertEqual((mark.obtained_marks, mark.maximum_marks, mark.weighted_marks, mark.weightage, mark.status),
                         ('72', '100', '7.2', '10', 'Uploaded'))

    def test_marks_extract_question_and_course_outcome_columns(self):
        headers = ['S.No', 'Student ID', 'Course Code', 'Max Marks', 'Weight', 'Total Marks',
                   'Weighted Marks', 'Remarks', '1A', '1B', '2A', '3', 'CO1', 'CO12']
        values = ['1', 'student', 'EX100', '-1', '-1', 'A', 'A', '', '1', '0', '2.5', '-2', 'A', '']
        html = '<table><tr>' + ''.join(f'<th>{header}</th>' for header in headers) + '</tr><tr>' \
            + ''.join(f'<td>{value}</td>' for value in values) + '</tr></table>'
        mark, = parse_detail(html, Course(1, 'EX100', None, ('Exam',)), 'Exam')
        self.assertEqual(mark.question_marks, {
            '1A': '1', '1B': '0', '2A': '2.5', '3': '-2', 'CO1': 'A', 'CO12': None,
        })
        self.assertEqual((mark.maximum_marks, mark.weightage, mark.obtained_marks, mark.weighted_marks),
                         ('-1', '-1', 'A', 'A'))

    def test_question_columns_are_enough_to_read_detail_without_totals(self):
        mark, = parse_detail(
            '<table><tr><th>Course Code</th><th>1A</th><th>Question 27B</th></tr>'
            '<tr><td>EX100</td><td>-1</td><td>3</td></tr></table>',
            Course(1, 'EX100', None, ('Exam',)), 'Exam')
        self.assertEqual(mark.question_marks, {'1A': '-1', 'Question 27B': '3'})


class AcademicRoutes(unittest.IsolatedAsyncioTestCase):
    async def test_academic_modules_require_an_authenticated_session(self):
        app = create_app()
        async with app.router.lifespan_context(app), httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                                                       base_url='http://127.0.0.1') as client:
            period = {'academic_year': 'one', 'semester': 'two'}
            self.assertEqual((await client.post('/api/dashboard/internals', json=period)).status_code, 403)
            for path in ('/api/dashboard/internals', '/api/dashboard/evaluation-plans', '/api/attendance', '/api/timetable'):
                with self.subTest(path=path):
                    response = await client.post(path, json=period, headers={'X-KL-ERP-Local': '1'})
                    self.assertEqual(response.status_code, 401)
                    self.assertEqual(response.headers['cache-control'], 'no-store')


class AcademicCache(unittest.TestCase):
    def test_explicit_refresh_preserves_other_reports_and_switching_period_clears_them(self):
        adapter = BrowserAdapter()
        adapter.cache_period = ('one', 'two')
        adapter.dashboard_cache[('one', 'two', False)] = object()
        adapter.attendance_cache[('one', 'two')] = []
        adapter.timetable_cache[('one', 'two')] = object()

        adapter.prepare_period_cache(Search(academic_year='one', semester='two', refresh=True), 'attendance')

        self.assertEqual(adapter.cache_period, ('one', 'two'))
        self.assertTrue(adapter.dashboard_cache)
        self.assertTrue(adapter.timetable_cache)
        self.assertEqual(adapter.attendance_cache, {})
        adapter.prepare_period_cache(Search(academic_year='one', semester='three'), 'attendance')
        self.assertEqual(adapter.dashboard_cache, {})
        self.assertEqual(adapter.attendance_cache, {})
        self.assertEqual(adapter.timetable_cache, {})
