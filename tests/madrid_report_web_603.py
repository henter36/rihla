"""From the repo root: python tests/madrid_report_web_603.py WEB_EXPORT REPORT.json EVIDENCE.json. Local replay only."""
import json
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
REPORT, EVIDENCE = sys.argv[2:4]
PLACE = json.loads(Path(REPORT).read_text())['plan']['days'][0]['startPlace']['name']


def connect(page, token):
    page.get_by_role('button', name='متابعة', exact=True).click()
    page.get_by_placeholder('رمز الاختبار المؤقت', exact=False).fill(token)
    page.get_by_role('button', name='اتصل بالخادم').click()
    page.get_by_role('button', name='افتح الواجهة الجديدة على هذا الخادم').click()
    page.get_by_text('وين ودّك تروح؟', exact=True).wait_for()


def exercise(pw,width):
 with subprocess.Popen(['node','scripts/device-fixture.mjs','--reference-report',REPORT,EVIDENCE],stdout=subprocess.PIPE,text=True) as proc:
  try:
    token=next(line.split(': ',1)[1].strip() for line in proc.stdout if line.startswith('Temporary fixture token'))
    b=pw.chromium.launch(executable_path=shutil.which('google-chrome') or shutil.which('chromium'))
    page=b.new_page(viewport={'width':width,'height':844},locale='ar-SA')
    page.set_default_timeout(10000)
    posts=[]
    responses=[]
    errors=[]
    def route(r):
        if not r.request.url.startswith(BASE+'/'):return r.abort()
        path=unquote(urlsplit(r.request.url).path)
        if r.request.method=='POST':
            posts.append(path)

        f=(ROOT/('index.html' if path=='/' else path[1:])).resolve()
        if f.is_relative_to(ROOT) and f.is_file():return r.fulfill(path=f)
        return r.continue_()
    page.route('**/*',route)
    page.on('pageerror',lambda e:errors.append(e))
    page.on('response',lambda r:responses.append(r) if '/itineraries/' in r.url else None)
    page.clock.set_fixed_time('2026-12-17T10:00:00Z')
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
    click('أوافق على إرسال','checkbox',False)
    click('أعدّ رحلتي')
    page.get_by_label('أين ستقيم؟',exact=True).fill(PLACE)
    click('تفاصيل إضافية','button',False)
    click('ثقافة','checkbox')
    click('مكثف','radio')
    for _ in range(2):click('إنقاص ينتهي')
    snap('request')
    click('أوافق','checkbox',False)
    click('اقترح البرنامج')
    consent=page.get_by_role('checkbox',name='أفهم')
    consent.wait_for()
    snap('plan')
    job=next(r for r in responses if r.url==BASE+'/itineraries/jobs')
    data=job.request.post_data_json
    assert data['travelers']['adults']==2 and data['travelers']['children']==0
    assert data['startDate']==data['endDate']=='2026-12-22'
    url=BASE+'/itineraries/'+data['requestId']
    plan=next(r.json()['referencePlan'] for r in responses if r.url==url)
    day,=plan['days']
    assert len(day['visits'])==3 and len(day['legs'])==4
    consent.click()
    with page.expect_response(url+'/approve') as save:
        click('احفظ الرحلة')
    result=save.value.json()
    assert save.value.status==201 and result['bookingExecuted'] is False
    trip=result['trip']['id']
    click('رجوع إلى رحلاتي')
    page.get_by_text('افتح البرنامج',exact=True).first.wait_for()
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
    for visit in day['visits']:
        minutes=visit['start']
        assert f'{minutes//60:02d}:{minutes%60:02d}' in body
    assert posts==['/itineraries/jobs','/itineraries/'+data['requestId']+'/approve']
    assert not errors
    print(width,'OK: identical saved plan after reload, 3 visits, 4 legs, one job, one save, no booking')
  finally:
    proc.terminate()
    if 'page' in locals() and sys.exc_info()[0]:
        print(page.locator('body').inner_text()[-750:].replace(token,'[redacted]'))
    if 'b' in locals():
        b.close()


with sync_playwright() as pw:
    for width in (320,390):
        exercise(pw,width)
