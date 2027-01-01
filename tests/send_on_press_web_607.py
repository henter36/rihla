"""#607 (owner, 17 Dec) on the web: no consent tick, the press sends the current inputs, and one
attempt keeps one id (double press, lost reply, unverifiable state, reload). Synthetic Madrid host.
Run from repo root with an Expo web export as first argument and Playwright installed."""
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit
from playwright.sync_api import sync_playwright

ROOT = Path(sys.argv[1]).resolve()
OUT = Path('evidence')
OUT.mkdir(exist_ok=True)
BASE = 'http://127.0.0.1:8788'
JOBS = '/itineraries/jobs'
NOTE = 'عند الضغط، تُرسل بيانات الرحلة الحالية لإعداد البرنامج.'
UNVERIFIED = 'تعذّر التحقق من طلبك السابق، ولم نرسل طلبًا جديدًا. حاول استرجاعه بعد قليل.'
SRC = Path('tests/partial_web_603.py').read_text(encoding='utf8')
SHARED = {}
exec(compile(SRC.split('\ndef home_checks')[0].replace('ROOT = Path(sys.argv[1]).resolve()', 'ROOT = None'), 'partial_web_603', 'exec'), SHARED)
connect, PALACE = SHARED['connect'], SHARED['PALACE']
# The Madrid form as partial_web_603 fills it, without its last press.
exec('def fill_form(page):' + SRC.split('def fill(page):')[1].split("    click('اقترح البرنامج')")[0], SHARED)
fill_form = SHARED['fill_form']


def run(browser, width, case):
    with subprocess.Popen(['node', 'scripts/device-fixture.mjs', '--reference-partial'], stdout=subprocess.PIPE, text=True) as proc:
        try:
            token = next(line.split(': ', 1)[1].strip() for line in proc.stdout if line.startswith('Temporary fixture token'))
            page = browser.new_page(viewport={'width': width, 'height': 844}, locale='ar-SA')
            page.set_default_timeout(9000)
            page.clock.set_fixed_time('2026-12-15T12:00:00Z')
            posts, reads, errors, ids = [], [], [], []
            state = {'drop_post': case in ('lost', 'changed', 'submit', 'allocation', 'interrupted', 'spacing', 'unverified', 'reload'), 'drop_read': case == 'unverified'}

            bodies, successful_reads = [], []
            def track(response):
                if response.ok and response.url.startswith(BASE + JOBS + '/'):
                    successful_reads.append(urlsplit(response.url).path)
            page.on('response', track)

            def route(r):
                if not r.request.url.startswith(BASE + '/'):
                    return r.abort()
                path = unquote(urlsplit(r.request.url).path)
                if path == '/itineraries/request-id' and posts and case == 'allocation':
                    return r.abort('connectionreset')
                if r.request.method == 'POST':
                    assert path == JOBS, path
                    posts.append(path)
                    bodies.append(r.request.post_data_json)
                    ids.append(bodies[-1]['requestId'])
                    if case == 'interrupted' and len(posts) == 2:
                        return r.abort('connectionreset')
                    if state['drop_post']:
                        state['drop_post'] = False
                        reply = r.fetch(max_redirects=0)
                        assert reply.status in (200, 201, 202), reply.status
                        return r.abort('connectionreset')
                if r.request.method == 'GET' and path.startswith(JOBS + '/'):
                    reads.append(path)
                    if state['drop_read']:
                        return r.abort('connectionreset')
                f = (ROOT / ('index.html' if path == '/' else path[1:])).resolve()
                if f.is_relative_to(ROOT) and f.is_file():
                    return r.fulfill(path=f)
                return r.continue_()
            page.route('**/*', route)
            page.on('pageerror', lambda e: errors.append(str(e).replace(token, '[redacted]')[:180]))
            page.goto(BASE)
            connect(page, token)
            fill_form(page)
            go = page.get_by_role('button', name='اقترح البرنامج', exact=True)
            assert page.get_by_role('checkbox', name='أوافق على إرسال', exact=False).count() == 0
            assert page.get_by_text(NOTE, exact=True).is_visible()
            page.get_by_label('نقطة بداية اليوم والعودة', exact=True).fill('مبيت اصطناعي')
            assert posts == [], 'opening and editing send nothing'
            page.screenshot(path=OUT / f'{width}-{case}-before.png')
            recover = page.get_by_role('button', name='استرجع الطلب السابق دون بحث جديد', exact=True)
            changed = page.get_by_role('button', name='أرسل طلبًا جديدًا بالتعديلات', exact=True)
            if case != 'double':
                go.click()
                recover.wait_for(timeout=20000)
                assert go.count() == changed.count() == 0
                assert page.get_by_text(NOTE, exact=True).count() == 0
                assert posts == [JOBS]
            replacement = case in ('submit', 'allocation', 'interrupted')
            if replacement:
                page.get_by_label('نقطة بداية اليوم والعودة', exact=True).fill('فندق آخر')
                changed.wait_for()
                assert posts == [JOBS] and not reads
                if case == 'allocation':
                    changed.click()
                    page.get_by_text('تعذّر بدء الطلب المعدّل', exact=False).wait_for()
                    assert posts == [JOBS]
                else:
                    # The fixed host rejects an edited place. Capture the actual body and
                    # exercise the original handle after refusal or interruption before receipt.
                    with page.expect_request(lambda r: r.method == 'POST' and r.url == BASE + JOBS):
                        changed.click()
                    recover.wait_for()
                    assert len(ids) == len(set(ids)) == 2
                    assert bodies[1] == {**bodies[0], 'requestId': ids[1],
                        'planning': {**bodies[0]['planning'], 'basePlace': 'فندق آخر'}}
                    if case == 'interrupted':
                        page.reload()
                        connect(page, token)
                        page.get_by_role('tab', name='رحلاتي').click()
                        page.get_by_role('button', name='استرجعه', exact=True).click()
                        page.get_by_text('تعذّر إكمال الطلب المعدّل', exact=False).wait_for()
                        assert reads == [JOBS + '/' + ids[1]]
                    else:
                        page.get_by_text('تعذّر إكمال الطلب المعدّل', exact=False).wait_for()
                recover.click()
            elif case == 'double':
                go.dblclick()
                assert posts == [JOBS], posts
            elif case in ('lost', 'spacing', 'changed'):
                assert posts == [JOBS]
                if case == 'spacing':
                    lodging = page.get_by_label('نقطة بداية اليوم والعودة', exact=True)
                    lodging.fill('مبيت اصطناعي ')
                    assert lodging.input_value().endswith(' ')
                    assert changed.count() == 0
                if case == 'changed':
                    page.get_by_label('نقطة بداية اليوم والعودة', exact=True).fill('فندق آخر')
                    changed.wait_for()
                    assert recover.bounding_box()['y'] < changed.bounding_box()['y']
                    assert posts == [JOBS] and not reads
                    assert page.get_by_text('ولا يلغي الطلب السابق', exact=False).is_visible()
                    changed.scroll_into_view_if_needed()
                    page.screenshot(path=OUT / f'{width}-changed-choice.png')
                recover.click()
            elif case == 'unverified':
                recover.click()
                page.get_by_text(UNVERIFIED, exact=True).wait_for(timeout=20000)
                assert posts == [JOBS] and reads, (posts, reads)
                assert changed.count() == go.count() == 0
                page.screenshot(path=OUT / f'{width}-{case}-warning.png')
                state['drop_read'] = False
                page.get_by_role('button', name='استرجع الطلب السابق دون بحث جديد', exact=True).click()
                assert posts == [JOBS]
            elif case == 'reload':
                assert posts == [JOBS]
                page.reload()
                connect(page, token)
                page.get_by_role('tab', name='رحلاتي').click()
                page.get_by_role('button', name='استرجعه', exact=True).click()
                assert posts == [JOBS], 'a reload reads the same attempt back'
            # The fixed appointment is already on the form. Only the draft has this visit.
            page.get_by_text('حديقة الريتيرو', exact=False).first.wait_for(timeout=20000)
            assert go.count() == recover.count() == 0
            if case != 'double':
                assert successful_reads and all(path == JOBS + '/' + ids[0] for path in successful_reads)
                assert reads[-1] == JOBS + '/' + ids[0]
                assert posts == [JOBS] * (2 if case in ('submit', 'interrupted') else 1)
            assert page.evaluate('document.documentElement.scrollWidth') == width
            assert not errors, errors
            page.screenshot(path=OUT / f'{width}-{case}-after.png')
            print(width, case, 'OK', f'posts={len(posts)} reads={len(reads)}')
            page.close()
        finally:
            proc.terminate()


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=shutil.which('google-chrome') or shutil.which('chromium'))
    for width in (320, 390):
        for case in ('double', 'lost', 'changed', 'submit', 'allocation', 'interrupted', 'spacing', 'unverified', 'reload'):
            run(browser, width, case)
    browser.close()
