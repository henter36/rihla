"""Run against a development or traveler web export. Network replies are entirely synthetic.
python tests/web_start_603.py <export-folder> [--traveler]
"""
import os
import sys
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

ROOT = Path(sys.argv[1]).resolve()
TRAVELER = '--traveler' in sys.argv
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

    def check_values():
        expect(page.get_by_label('إلى أين؟', exact=True)).to_have_value('مدريد')
        expect(page.get_by_label('الانطلاق من', exact=True)).to_have_value('الرياض')

    page.route('**/*', serve)
    page.goto(WEB)
    expect(page.get_by_text('وين ودّك تروح؟', exact=True)).to_be_visible()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    field = page.get_by_label('إلى أين؟', exact=True)
    field.click()
    field.fill('مدريد')
    click('ابدأ')
    page.get_by_label('الانطلاق من', exact=True).fill('الرياض')
    click('متابعة الطلب')
    assert not calls
    if TRAVELER:
        expect(page.get_by_role('alert')).to_be_visible()
        expect(page.get_by_placeholder('رمز الاختبار المؤقت')).to_have_count(0)
        check_values()
        click('→ البداية')
        assert not calls
    else:
        click('العودة إلى الطلب')
        check_values()
        click('متابعة الطلب')
        page.get_by_placeholder('رمز الاختبار المؤقت').fill('rihla-fixture-webcheck')
        click('اتصل بالخادم')
        expect(page.get_by_role('button', name='أعدّ رحلتي', exact=True)).to_be_visible()
        check_values()
        assert ('GET', API + '/me/trips') in calls
        assert all(m in ('GET', 'OPTIONS') and url.startswith(API + '/') for m, url in calls)
    assert not errors, errors
    page.close()
    print(width, 'PASS')


with sync_playwright() as pw:
    chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    for screen_width in (320, 390):
        verify(chromium, screen_width)
    chromium.close()
