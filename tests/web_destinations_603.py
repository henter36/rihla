"""Run against a development or traveler web export. Network replies are entirely synthetic.
python tests/web_destinations_603.py <export-folder> [--local-start]
"""
import os
import sys
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

ROOT = Path(sys.argv[1]).resolve()
LOCAL = '--local-start' in sys.argv
WEB = 'http://localhost:8181'
API = 'http://127.0.0.1:8788'
REPLIES = {'/health': {'fixture': True, 'providerResponses': 'synthetic'},
           '/trips': [], '/me/trips': {'trips': []}}


def verify(browser, width):
    page = browser.new_page(viewport={'width': width, 'height': 810}, service_workers='block')
    calls, errors = [], []
    page.set_default_timeout(6000)
    page.on('pageerror', lambda error: errors.append(error))

    def serve(route):
        req = route.request
        path = urlsplit(req.url).path
        if req.url.startswith(WEB + '/'):
            asset = (ROOT / (path.lstrip('/') or 'index.html')).resolve()
            if asset.is_relative_to(ROOT) and asset.is_file():
                return route.fulfill(path=asset)
            return route.fulfill(status=404)
        calls.append((req.method, req.url))
        if not req.url.startswith(API + '/') or req.method not in ('GET', 'OPTIONS'):
            return route.abort()
        headers = {'Access-Control-Allow-Origin': WEB,
                   'Access-Control-Allow-Headers': req.headers.get('access-control-request-headers', 'Authorization'),
                   'Access-Control-Allow-Methods': 'GET, OPTIONS'}
        if req.method == 'OPTIONS':
            return route.fulfill(status=204, headers=headers)
        return route.fulfill(status=200 if path in REPLIES else 404, headers=headers, json=REPLIES.get(path, {}))

    def click(title):
        page.get_by_role('button', name=title, exact=True).click()

    page.route('**/*', serve)
    for raw, problem in [('مدريد، Madrid', 'الوجهة موجودة في مسارك.'), ('،', 'اكتب اسم الوجهة.'),
                         ('س' * 201, 'اختصر أسماء الوجهات إلى 200 حرف أو أقل.'), ('مدريد', None)]:
        page.goto(WEB)
        if not LOCAL:
            click('متابعة')
            page.get_by_placeholder('رمز الاختبار المؤقت').fill('rihla-fixture-webcheck')
            click('اتصل بالخادم')
            click('افتح الواجهة الجديدة على هذا الخادم')
        field = page.get_by_label('إلى أين؟', exact=True)
        field.fill(raw)
        click('ابدأ')
        action = page.get_by_role('button', name='متابعة الطلب' if LOCAL else 'أعدّ رحلتي', exact=True)
        expect(field).to_have_value(raw)
        if problem:
            expect(page.get_by_text(problem, exact=True)).to_be_visible()
            expect(action).to_be_disabled()
            expect(page.get_by_placeholder('رمز الاختبار المؤقت')).to_have_count(0)
            field.fill('برشلونة')
            expect(action).to_be_enabled()
        else:
            expect(action).to_be_enabled()
            if LOCAL:
                action.click()
                expect(page.get_by_placeholder('رمز الاختبار المؤقت')).to_be_visible()
        assert not any(method == 'POST' for method, url in calls)
    if LOCAL:
        assert not calls
    assert not errors, errors
    page.close()
    print(width, 'PASS')


with sync_playwright() as pw:
    chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    for screen_width in (320, 390):
        verify(chromium, screen_width)
    chromium.close()
