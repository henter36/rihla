"""Use the development web export with intercepted HTTP and local sample days."""
from functools import partial
import json
import re
import subprocess
from pathlib import Path
from playwright.sync_api import expect
from web_fixture_603 import API, WEB, run

PROJECT = Path(__file__).resolve().parents[1]
REQUEST = '11111111-1111-4111-8111-111111111111'
POINT = 'ميدان تقسيم، إسطنبول'


def draft(body):
    script = """
    const edits = require('./mobile/ui/preview-edits.cjs');
    const sample = require('./contracts/examples/current/trip-model.json');
    const input = JSON.parse(require('node:fs').readFileSync(0,'utf8'));
    process.stdout.write(JSON.stringify(edits.generatedDraft(input,sample)));
    """
    return json.loads(subprocess.check_output(['node', '-e', script], cwd=PROJECT,
                                             input=json.dumps(body).encode()))


def verify(page, calls, click, *, with_stay):
    sent = []

    def itineraries(route):
        req = route.request
        headers = {'Access-Control-Allow-Origin': WEB, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
                   'Access-Control-Allow-Headers': req.headers.get('access-control-request-headers', 'authorization')}
        if req.method == 'OPTIONS':
            return route.fulfill(status=204, headers=headers)
        op = req.url.split('/')[-1]
        if op == 'request-id':
            return route.fulfill(headers=headers, json={'requestId': REQUEST})
        if op == 'jobs' and req.method == 'POST':
            sent.append(req.post_data_json)
            return route.fulfill(status=202, headers=headers, json={'requestId': REQUEST, 'status': 'draft_ready'})
        if op == REQUEST and req.method == 'GET':
            return route.fulfill(headers=headers, json=draft(sent[-1]))
        return route.abort()

    def label(title):
        return page.get_by_label(title, exact=True)

    def button(title):
        return page.get_by_role('button', name=title, exact=True)

    page.route(API + '/itineraries/**', itineraries)
    page.goto(WEB)
    label('إلى أين؟').fill('إسطنبول')
    click('ابدأ')
    page.get_by_text('تاريخ أو تاريخان', exact=True).click()
    click('الشهر التالي')
    dates = page.get_by_role('button', name=re.compile(r'^\d{4}-\d{2}-\d{2}$'))
    start, end = [dates.nth(i).get_attribute('aria-label') for i in (2, 4)]
    click(start)
    click(end)
    click('متابعة الطلب')
    page.get_by_placeholder('رمز الاختبار المؤقت').fill('rihla-fixture-webcheck')
    click('اتصل بالخادم')
    click('أعدّ رحلتي')
    stay = label('المبيت (اختياري)')
    point = label('نقطة بداية اليوم والعودة')
    expect(stay).to_have_value('')
    expect(button('اقترح البرنامج')).to_be_disabled()
    click('استخدم ' + POINT)
    expect(point).to_have_value(POINT)
    stay.fill('فندق المسافر')
    expect(point).to_have_count(0)
    expect(button('اقترح البرنامج')).to_be_enabled()
    stay.fill('')
    expect(point).to_have_value('')
    click('استخدم ' + POINT)
    expect(button('اقترح البرنامج')).to_be_enabled()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    if with_stay:
        stay.fill('فندق المسافر')
    assert not sent
    click('اقترح البرنامج')
    button('جهّز الأماكن والانتقالات').wait_for()
    assert len(sent) == 1
    body = sent[0]
    assert body['planning']['basePlace'] == ('فندق المسافر' if with_stay else POINT)
    assert body['startDate'] == start and body['endDate'] == end
    assert (POINT if with_stay else 'فندق المسافر') not in json.dumps(body, ensure_ascii=False)
    expect(page.get_by_text('اليوم 3 ·', exact=False)).to_be_visible()
    assert not any(method == 'POST' for method, url in calls)


for known_stay in (False, True):
    run(partial(verify, with_stay=known_stay))
