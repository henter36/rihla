"""Run from repo root with an Expo web export as first argument and Playwright installed."""
import json
import os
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
PALACE = 'جولة القصر الملكي'


def connect(page, token):
    page.get_by_role('button', name='متابعة', exact=True).click()
    page.get_by_placeholder('رمز الاختبار المؤقت', exact=False).fill(token)
    page.get_by_role('button', name='اتصل بالخادم').click()
    page.get_by_role('button', name='افتح الواجهة الجديدة على هذا الخادم').click()
    page.get_by_text('وين ودّك تروح؟', exact=True).wait_for()


def fill(page):
    def click(name, role='button', exact=True):
        page.get_by_role(role, name=name, exact=exact).click()
    page.get_by_label('إلى أين؟', exact=True).fill('مدريد')
    click('ابدأ')
    click('تاريخ أو تاريخان','radio')
    page.get_by_role('button',name='2026-12-22').first.click()
    page.get_by_role('button',name='2026-12-23').last.click()
    click('زيادة البالغون')
    click('أوافق على إرسال','checkbox',False)
    click('أعدّ رحلتي')
    page.get_by_label('أين ستقيم؟',exact=True).fill('مبيت اصطناعي')
    click('تفاصيل إضافية','button',False)
    click('ثقافة','checkbox')
    click('مكثف','radio')
    for _ in range(2):
        click('إنقاص ينتهي')
    click('+ أضف موعدًا ثابتًا')
    for label in ('اسم الموعد','المكان'):
        page.get_by_label(label,exact=True).fill(PALACE)
    for name in ('الساعة 14','الدقيقة 30','ساعة ونصف'):
        click(name,'radio')
    click('أضفه')
    click('أوافق','checkbox',False)
    click('اقترح البرنامج')


def exercise(browser,width):
    with subprocess.Popen(['node','scripts/device-fixture.mjs','--reference-partial'],stdout=subprocess.PIPE,text=True) as proc:
        try:
            token=next(line.split(': ',1)[1].strip() for line in proc.stdout if line.startswith('Temporary fixture token'))
            page=browser.new_page(viewport={'width':width,'height':844},locale='ar-SA')
            page.set_default_timeout(9000)
            page.clock.set_fixed_time('2026-12-15T12:00:00Z')
            def route(r):
                if not r.request.url.startswith(BASE+'/'):
                    return r.abort()
                path=unquote(urlsplit(r.request.url).path)
                f=(ROOT/('index.html' if path=='/' else path[1:])).resolve()
                if f.is_relative_to(ROOT) and f.is_file():
                    return r.fulfill(path=f)
                return r.continue_()
            page.route('**/*',route)
            page.on('pageerror',lambda error: print(str(error).replace(token,'[redacted]')[:180]))
            page.goto(BASE)
            connect(page,token)
            fill(page)
            page.wait_for_timeout(1200)
            print(page.locator('body').inner_text()[-900:].replace(token,'[redacted]'))
            page.screenshot(path=OUT/f'{width}-form.png')
        except Exception:
            if 'page' in locals():
                print(page.locator('body').inner_text()[-950:].replace(token,'[redacted]'))
            raise
        finally:
            proc.terminate()
            if 'page' in locals():
                page.close()


with sync_playwright() as pw:
    app=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or shutil.which('google-chrome'))
    print(app.version)
    for width in (390,320):
        exercise(app,width)
    app.close()
