import os
import sys
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

ROOT = Path(sys.argv[1]).resolve()
WEB = 'http://localhost:8181'
API = 'http://127.0.0.1:8788'
REPLIES = {'/health': {'fixture': True, 'providerResponses': 'synthetic'},
           '/trips': [], '/me/trips': {'trips': []}}


def run_case(browser, width, scenario):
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
    scenario(page, calls, click)
    assert not errors, errors
    page.close()
    print(width, 'PASS')


def run(scenario):
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for screen_width in (320, 390):
            run_case(chromium, screen_width, scenario)
        chromium.close()
