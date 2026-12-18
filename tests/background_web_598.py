"""From repo root: python tests/background_web_598.py WEB_EXPORT [--restart]. Synthetic #671 transport only.
Combined web acceptance for #598 and #607 before the live retrial: no consent tick (the note under
«أعدّ رحلتي» says the press sends), a double press sends one request, the lost reply is read back,
301 s pass, the page reloads before saving, one save, identical reopen.
--restart restarts the stateful synthetic server process while the provider works,
using the same isolated attempt and provider ledgers. The connection-probe host stays up."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:8788'
API = '/unified-trip-fixture/'
ROOT = Path(sys.argv[1]).resolve()
RESTART = '--restart' in sys.argv[2:]
NOTE = 'عند الضغط، تُرسل بيانات الرحلة الحالية لإعداد البرنامج.'
OUT = Path('evidence')
OUT.mkdir(exist_ok=True)


def exercise(browser, width):
    page = browser.new_page(viewport={'width': width, 'height': 844}, locale='ar-SA')
    page.set_default_timeout(9000)
    page.clock.set_fixed_time('2026-12-17T04:00:00Z')
    posts, errors, replies = [], [], []
    page.on('pageerror', lambda error: errors.append(type(error).__name__))
    with tempfile.TemporaryDirectory(prefix='rihla-background-web-') as directory, subprocess.Popen(
            ['node', 'scripts/device-fixture.mjs', '--unified-v28'],
            stdout=subprocess.PIPE, text=True) as host:
        def start_driver(reopen=False):
            args = ['node', 'tests/background_web_driver.mjs']
            env = os.environ.copy()
            env.pop('RIHLA_BACKGROUND_PROOF_DIRECTORY', None)
            if RESTART:
                env['RIHLA_BACKGROUND_PROOF_DIRECTORY'] = directory
                if reopen:
                    args.append('--reopen')
            return subprocess.Popen(args, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)

        driver = start_driver()

        def stop_driver(process):
            process.terminate()
            process.wait(timeout=10)
            process.stdin.close()
            process.stdout.close()

        def exchange(op, body=None):
            print(json.dumps(dict(op=op, body=body)), file=driver.stdin, flush=True)
            return json.loads(driver.stdout.readline())

        def route(r):
            req = r.request
            if not req.url.startswith(BASE + '/'):
                return r.abort()
            path = urlsplit(req.url).path
            if path.startswith(API):
                op = path[len(API):]
                if req.method == 'POST':
                    assert op in ('requests', 'recover', 'save')
                    posts.append(op)
                else:
                    assert req.method == 'GET' and (op == 'trips' or op.startswith('trips/'))
                value = exchange(op, req.post_data_json if req.method == 'POST' else None)
                if op in ('requests', 'recover'):
                    replies.append(value['status'])
                if op == 'requests':  # Accepted by the ledger; browser never receives the reply.
                    return r.abort('connectionreset')
                return r.fulfill(json=value)
            assert req.method == 'GET'
            asset = (ROOT / ('index.html' if path == '/' else path[1:])).resolve()
            if asset.is_relative_to(ROOT) and asset.is_file():
                return r.fulfill(path=asset)
            return r.continue_()

        def click(name, role='button', exact=True):
            page.get_by_role(role, name=name, exact=exact).click()

        def connect():
            click('متابعة')
            page.get_by_placeholder('رمز الاختبار المؤقت', exact=False).fill(token)
            click('اتصل بالخادم', exact=False)
            click('افتح الواجهة الجديدة على هذا الخادم', exact=False)
            page.get_by_text('وين ودّك تروح؟', exact=True).wait_for()

        def capture(stage):
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            page.screenshot(path=OUT / f'{width}-{stage}.png')

        try:
            token = next(line.split(': ', 1)[1].strip() for line in host.stdout
                         if line.startswith('Temporary fixture token'))
            page.route('**/*', route)
            page.goto(BASE)
            connect()
            page.get_by_label('إلى أين؟', exact=True).fill('مدريد وإشبيلية')
            click('ابدأ')
            page.get_by_label('الانطلاق من', exact=True).fill('الرياض')
            click('زيادة البالغون')
            click('زيادة الأطفال')
            # #607: no consent tick; the note says the press sends. Typing sent nothing.
            assert page.get_by_role('checkbox', name='أوافق على إرسال', exact=False).count() == 0
            assert page.get_by_text(NOTE, exact=False).is_visible()
            assert posts == []
            page.get_by_role('button', name='أعدّ رحلتي', exact=True).dblclick()
            retry = page.get_by_role('button', name='استرجع الخطة')
            retry.wait_for()
            capture('lost')
            click('البداية', 'tab')
            with page.expect_response(BASE + API + 'recover'):
                click('رحلاتي', 'tab')
            retry.wait_for()
            assert replies == ['unknown_outcome', 'unknown_outcome']
            assert page.get_by_role('button', name='احفظ في رحلاتي').count() == 0
            capture('waiting')
            if RESTART:
                original_pid = driver.pid
                stop_driver(driver)
                driver = start_driver(reopen=True)
                assert driver.pid != original_pid
            assert exchange('advance') == 301000
            page.clock.fast_forward(301000)
            # Lose all React state before saving. Reconnect to the same synthetic host.
            keys = page.evaluate("Object.keys(sessionStorage).filter(k=>k.startsWith('rihla.pending.'))")
            assert len(keys) == 1
            raw = page.evaluate('k=>sessionStorage.getItem(k)', keys[0])
            assert token not in raw and 'مدريد' not in raw and 'requestId' not in raw
            page.reload()
            connect()
            click('رحلاتي', 'tab')
            resume = page.get_by_role('button', name='استرجعه', exact=True)
            resume.wait_for()
            capture('before-save')
            resume.click()
            save = page.get_by_role('button', name='احفظ في رحلاتي')
            save.wait_for()
            assert replies[-1] == 'draft_ready'
            capture('ready')
            with page.expect_response(BASE + API + 'save') as saved:
                save.click()
            trip = saved.value.json()
            page.get_by_role('button', name='افتح الخطة').wait_for()
            assert page.evaluate('k=>sessionStorage.getItem(k)', keys[0]) is None
            page.reload()
            connect()
            click('رحلاتي', 'tab')
            with page.expect_response(BASE + API + 'trips/' + trip['id']) as read:
                click('افتح الخطة')
            assert read.value.json() == trip
            for city in ('Madrid', 'Sevilla'):
                page.get_by_text(city, exact=True).first.wait_for()
            capture('reopened')
            assert posts == ['requests', 'recover', 'recover', 'save']
            assert exchange('finish') == ['POST', 'GET', 'GET']
            assert not errors
            print(width, 'OK: no tick, double press sent once, 301s simulated, one provider POST, two polls, pre-save reload, one save, identical reopen',
                  'with server restart' if RESTART else '')
        except Exception:
            print(width, posts, replies)
            raise
        finally:
            host.terminate()
            stop_driver(driver)
            page.close()


with sync_playwright() as pw:
    app = pw.chromium.launch(executable_path=shutil.which('google-chrome') or shutil.which('chromium'))
    for size in (320, 390):
        exercise(app, size)
    app.close()
