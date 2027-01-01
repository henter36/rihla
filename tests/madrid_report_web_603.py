"""From the repo root: python tests/madrid_report_web_603.py WEB_EXPORT REPORT.json EVIDENCE.json [--expect-run RUN_ID] [--drop-replies job|save|both]. Local replay only."""
import argparse
import hashlib
import json
import shutil
import time
import subprocess
from pathlib import Path
from urllib.parse import unquote, urlsplit
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
parser.add_argument('export', type=Path)
parser.add_argument('report', type=Path)
parser.add_argument('evidence', type=Path)
parser.add_argument('--expect-run', help='Operator-selected report ID, requires host support from #670')
parser.add_argument('--drop-replies', choices=('job', 'save', 'both'),
                    help='Discard successful local HTTP replies after the fixture processes the POST')
args = parser.parse_args()
ROOT = args.export.resolve()
lose_job = args.drop_replies in ('job', 'both')
lose_save = args.drop_replies in ('save', 'both')
OUT = Path('evidence')
if args.drop_replies:
    OUT = OUT / ('lost-' + args.drop_replies)
OUT.mkdir(parents=True, exist_ok=True)
BASE = 'http://127.0.0.1:8788'
# The historical trip must still be in the future for both browser and fixture.
# Scope the clock to the disposable Node child. Keep real timers for HTTP and measurements.
REPLAY_TIME = '2026-12-17T10:00:00Z'
fixture_clock = f"data:text/javascript,Date.now=()=>Date.parse('{REPLAY_TIME}')"
command = ['node', '--import', fixture_clock, 'scripts/device-fixture.mjs',
           '--reference-report', args.report, args.evidence]
if args.expect_run is not None:
    command.extend(['--expect-run', args.expect_run])

# Pin the run independently of the supplied files. Reject a wrong pair before launching Chrome.
expected_run = args.expect_run if args.expect_run is not None else 'MAD22-REFERENCE-01-SOL'
raw = args.report.read_bytes()
report = json.loads(raw)
facts = json.loads(args.evidence.read_bytes())
if not expected_run or report.get('runId') != expected_run or facts.get('runId') != expected_run:
    parser.error('unexpected report or evidence run')
if hashlib.sha256(raw).hexdigest() != facts.get('reportSha256'):
    parser.error('evidence does not match report bytes')
source_day, = report['plan']['days']
PLACE = source_day['startPlace']['name']


def check_schedule(day):
    # The server may normalize endpoints and project facts, but must not swap, drop or retime visits.
    for key in ('date', 'zone', 'city', 'start', 'end'):
        assert day[key] == source_day[key], key
    for group, fields in [('visits', ('id', 'title', 'start', 'durationMinutes')),
                          ('legs', ('id', 'mode', 'departAt', 'arriveAt', 'durationMinutes'))]:
        actual = [tuple(item[k] for k in fields) for item in day[group]]
        expected = [tuple(item[k] for k in fields) for item in source_day[group]]
        assert actual == expected, group


def connect(page, token):
    page.get_by_role('button', name='متابعة', exact=True).click()
    page.get_by_placeholder('رمز الاختبار المؤقت', exact=False).fill(token)
    page.get_by_role('button', name='اتصل بالخادم').click()
    page.get_by_role('button', name='افتح الواجهة الجديدة على هذا الخادم').click()
    page.get_by_text('وين ودّك تروح؟', exact=True).wait_for()


def exercise(pw,width):
    with subprocess.Popen(command,stdout=subprocess.PIPE,text=True) as proc:
        try:
            token=next(line.split(': ',1)[1].strip() for line in proc.stdout if line.startswith('Temporary fixture token'))
            b=pw.chromium.launch(executable_path=shutil.which('google-chrome') or shutil.which('chromium'))
            page=b.new_page(viewport={'width':width,'height':844},locale='ar-SA')
            page.set_default_timeout(15000)
            posts=[]
            job_inputs=[]
            dropped={}
            responses=[]
            errors=[]
            def route(r):
                if not r.request.url.startswith(BASE+'/'):return r.abort()
                path=unquote(urlsplit(r.request.url).path)
                if r.request.method=='POST':
                    posts.append(path)
                    if path=='/itineraries/jobs':
                        job_inputs.append(r.request.post_data_json)
                    discard=(lose_job and path=='/itineraries/jobs') or (
                        lose_save and job_inputs and path=='/itineraries/'+job_inputs[0]['requestId']+'/approve')
                    if discard and path not in dropped:
                        # Forward once to the fixture. Never fabricate a response or retry the write.
                        response=r.fetch(max_retries=0, max_redirects=0)
                        dropped[path]=(response.status,response.json())
                        return r.abort('failed')

                f=(ROOT/('index.html' if path=='/' else path[1:])).resolve()
                if f.is_relative_to(ROOT) and f.is_file():return r.fulfill(path=f)
                return r.continue_()
            page.route('**/*',route)
            page.on('pageerror',lambda e:errors.append(e))
            page.on('response',lambda r:responses.append(r) if '/itineraries/' in r.url else None)
            page.clock.set_fixed_time(REPLAY_TIME)
            page.goto(BASE)
            connect(page,token)
            def snap(name):
                page.wait_for_timeout(400)
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                page.screenshot(path=OUT/f'{width}-{name}.png')
            def click(name,role='button',exact=True):
                page.get_by_role(role,name=name,exact=exact).click()
            page.get_by_label('إلى أين؟',exact=True).fill('مدريد')
            click('ابدأ')
            click('تاريخ أو تاريخان','radio')
            page.get_by_role('button',name='2026-12-22').first.click()
            page.get_by_role('button',name='2026-12-22').last.click()
            click('زيادة البالغون')
            click('أعدّ رحلتي')
            page.get_by_label('نقطة بداية اليوم والعودة',exact=True).fill(PLACE)
            click('تفاصيل إضافية','button',False)
            click('ثقافة','checkbox')
            click('مكثف','radio')
            for _ in range(2):click('إنقاص ينتهي')
            snap('request')
            started = time.perf_counter()
            click('اقترح البرنامج')
            consent=page.get_by_role('checkbox',name='أفهم')
            if lose_job:
                recover=page.get_by_role('button',name='استرجع الطلب السابق دون بحث جديد',exact=True)
                recover.wait_for()
                assert dropped['/itineraries/jobs'][0]==200
                for label in ('اقترح البرنامج','أرسل طلبًا جديدًا بالتعديلات'):
                    assert page.get_by_role('button',name=label,exact=True).count()==0
                recover.scroll_into_view_if_needed()
                snap('recovery')
                started=time.perf_counter()
                recover.click()
            consent.wait_for()
            print(width, 'recovery' if lose_job else 'proposal', 'to visible save consent (ms)', round((time.perf_counter()-started)*1000))
            cards = page.get_by_test_id('schedule-visit')
            assert cards.count() == 3
            assert cards.get_by_role('link', name='في الخرائط').count() > 0
            assert 'المصدر:' not in page.locator('body').inner_text()
            assert page.get_by_test_id('visit-no-photo').count() == 0
            snap('plan')
            data,=job_inputs
            assert data['travelers']['adults']==2 and data['travelers']['children']==0
            assert data['startDate']==data['endDate']=='2026-12-22'
            url=BASE+'/itineraries/'+data['requestId']
            plan=next(r.json()['referencePlan'] for r in responses if r.url==url)
            day,=plan['days']
            assert len(day['visits'])==3 and len(day['legs'])==4
            check_schedule(day)
            consent.click()
            saved=time.perf_counter()
            if lose_save:
                click('احفظ الرحلة')
                page.get_by_role('button',name='رجوع إلى رحلاتي',exact=True).wait_for()
                status,result=dropped['/itineraries/'+data['requestId']+'/approve']
                print(width,'save recovery (ms)',round((time.perf_counter()-saved)*1000))
                snap('recovered-save')
            else:
                with page.expect_response(url+'/approve') as save:
                    click('احفظ الرحلة')
                status,result=save.value.status,save.value.json()
            assert status==201 and result['bookingExecuted'] is False
            trip=result['trip']['id']
            click('رجوع إلى رحلاتي')
            page.get_by_text('افتح البرنامج',exact=True).first.wait_for()
            assert page.get_by_text('بعد 5 أيام', exact=True).is_visible()
            snap('list')
            page.reload()
            connect(page,token)
            page.get_by_role('tab',name='رحلاتي').click()
            with page.expect_response(BASE+'/trips/'+trip+'/model') as model:
                page.get_by_text('افتح البرنامج',exact=True).first.click()
            assert model.value.json()['referencePlan']==plan
            page.get_by_text('3 أنشطة',exact=False).first.wait_for()
            snap('reopened')
            body=page.locator('body').inner_text()
            cursor=0
            for visit in day['visits']:
                minutes=visit['start']
                start=f'{minutes//60:02d}:{minutes%60:02d}'
                cursor=body.index(start,cursor)+len(start)
            assert posts==['/itineraries/jobs','/itineraries/'+data['requestId']+'/approve']
            assert len(dropped)==int(lose_job)+int(lose_save)
            assert not errors
            print(width,'OK: identical saved plan after reload, 3 visits, 4 legs, one job, one save, no booking')
        finally:
            proc.terminate()
            if 'b' in locals():
                b.close()


with sync_playwright() as pw:
    for width in (320,360,390):
        exercise(pw,width)
