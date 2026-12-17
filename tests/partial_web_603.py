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


def home_checks(page,width):
    page.evaluate("document.fonts.ready")
    page.locator('img').first.wait_for(state='attached')
    page.evaluate("Promise.all([...document.images].map(i=>i.decode()))")
    page.screenshot(path=OUT/f'{width}-start.png')
    titles=['لديّ وجهة','لديّ حجوزات','معي سيارة','عندي رغبات','حسب ميزانيتي','أصف رحلتي']
    for index,title in enumerate(titles):
        button=page.get_by_role('button',name=title)
        assert button.count()==1, title
        assert button.is_disabled()==(index>=2), title
        box=button.bounding_box()
        assert box['width']>=44 and box['height']>=44
        if index%2==0:
            right=box
        else:
            assert right['x']>box['x'] and abs(right['y']-box['y'])<2
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.get_by_role('button',name=titles[0]).click()
    page.get_by_text('تاريخ أو تاريخان',exact=False).first.wait_for()
    page.get_by_role('tab',name='البداية').click()
    page.get_by_role('button',name=titles[1]).click()
    page.get_by_text('الخطة المجانية',exact=True).first.wait_for()
    page.get_by_role('tab',name='البداية').click()
    page.get_by_role('button',name='كل رحلاتي').click()
    page.get_by_text('ابدأ رحلتك الأولى',exact=True).first.wait_for()
    assert page.get_by_role('button',name='أعدّ رحلتي').count()==0
    page.get_by_role('tab',name='البداية').click()
    print(width,'home entry paths OK')


def booking_entry(page,width):
    page.get_by_text('وصلنا حجز طيرانك',exact=True).wait_for()
    review=page.get_by_text('راجع التواريخ قبل المتابعة',exact=False).first
    review.scroll_into_view_if_needed()
    page.screenshot(path=OUT/f'{width}-arrival.png')
    page.get_by_role('button',name='لديّ حجوزات').click()
    page.get_by_text('من حجزك',exact=True).wait_for()
    assert page.get_by_label('إلى أين؟',exact=True).input_value()=='إسطنبول'
    assert not page.get_by_role('checkbox',name='أوافق على إرسال').is_checked()
    body=page.locator('body').inner_text()
    assert '2027-01-15' in body and 'تنتهي في 2027-01-19' in body
    assert 'وقت الوصول غير متحقق' in body
    assert 'الوصول إلى مطار إسطنبول' in body and '14:00' in body
    assert PALACE not in body
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.screenshot(path=OUT/f'{width}-prefill.png')
    page.get_by_text('الوصول إلى مطار إسطنبول',exact=True).first.evaluate("el=>el.scrollIntoView({block:'center'})")
    badge=page.get_by_text('وقت مقترح · يحتاج مراجعة',exact=True)
    assert badge.count()==1 and badge.is_visible()
    page.screenshot(path=OUT/f'{width}-fixed.png')
    page.get_by_role('button',name='احذفه',exact=True).click()
    page.get_by_text('وقت الوصول غير متحقق',exact=False).wait_for(state='detached')
    assert badge.count()==0
    assert page.get_by_text('الوصول إلى مطار إسطنبول',exact=True).count()==0
    assert not page.get_by_role('checkbox',name='أوافق على إرسال').is_checked()
    page.get_by_role('button',name='رجوع',exact=True).click()
    # Reopening via Trips or the trip-start hub must use the unchanged inbox suggestion.
    for via_hub in (False,True):
        if via_hub:
            page.get_by_role('button',name='+ رحلة جديدة',exact=True).click()
            page.get_by_text('كيف تحب تبدأ؟',exact=True).wait_for()
            page.get_by_text('راجع التواريخ قبل المتابعة',exact=False).first.wait_for()
            page.screenshot(path=OUT/f'{width}-booking-hub.png')
        cta='أكمل حوله' if via_hub else 'صمّم الرحلة'
        page.get_by_role('button',name=cta,exact=True).click()
        page.get_by_text('وقت الوصول غير متحقق',exact=False).first.wait_for()
        page.get_by_text('الوصول إلى مطار إسطنبول',exact=True).first.wait_for()
        assert page.get_by_label('إلى أين؟',exact=True).input_value()=='إسطنبول'
        assert not page.get_by_role('checkbox',name='أوافق على إرسال').is_checked()
        page.get_by_role('button',name='رجوع',exact=True).click()
    print(width,'booking prefill, removal, Trips and hub re-open with consent off OK')


def lodging_entry(page,token,width,snapshot):
    # Replay the unmodified API snapshots from the isolated synthetic account.
    page.route(BASE+'/me/booking-inbox',lambda route: route.fulfill(json=snapshot['confirmed']))
    page.reload()
    connect(page,token)
    page.get_by_text('وصلنا حجز إقامتك',exact=True).wait_for()
    page.screenshot(path=OUT/f'{width}-hotel-arrival.png')
    page.get_by_role('button',name='لديّ حجوزات').click()
    page.get_by_text('من حجزك',exact=True).wait_for()
    assert page.get_by_label('إلى أين؟',exact=True).input_value()=='Istanbul'
    hotel=page.get_by_label('أين ستقيم؟',exact=True)
    assert hotel.input_value()=='Example Hotel'
    body=page.locator('body').inner_text()
    assert '2027-01-15' in body and 'تنتهي في 2027-01-19' in body
    assert 'وقت مقترح' not in body and 'وقت الوصول غير متحقق' not in body
    assert not page.get_by_role('checkbox',name='أوافق على إرسال').is_checked()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.screenshot(path=OUT/f'{width}-hotel-dates.png')
    hotel.evaluate("el=>el.scrollIntoView({block:'center'})")
    page.screenshot(path=OUT/f'{width}-hotel-place.png')
    page.route(BASE+'/me/booking-inbox',lambda route: route.fulfill(json=snapshot['cancelled']))
    page.reload()
    connect(page,token)
    assert page.get_by_text('وصلنا حجز إقامتك',exact=True).count()==0
    page.get_by_role('button',name='لديّ حجوزات').click()
    page.get_by_text('الخطة المجانية',exact=True).first.wait_for()
    print(width,'hotel dates, base, consent and cancellation OK')


def removal_checks(page,token,check,drop,posts,saved_id):
    garden='حديقة الريتيرو'
    market='سوق سان ميغيل'
    base='/reference-partial-fixture/removals/'
    def click(name):
        page.get_by_role('button',name=name,exact=True).click()
    def reopen():
        page.reload()
        connect(page,token)
        page.get_by_role('tab',name='رحلاتي').click()
        page.get_by_text('افتح البرنامج',exact=True).first.click()
    def start():
        page.get_by_text('اليوم 2',exact=False).first.click()
        page.get_by_text(garden,exact=True).first.click()
        click('معاينة حذف الزيارة')
        check('remove-preview','مراجعة الحذف','ستُحذف هذه الزيارة',market,'13:30','من 1 إلى 2')
        assert 'لم يُحذف النشاط' not in page.locator('body').inner_text()
        for label in ('اعتمد حذف الزيارة','احتفظ بالبرنامج الحالي'):
            button=page.get_by_role('button',name=label,exact=True)
            assert button.evaluate('''el=>{
                const b=el.getBoundingClientRect();
                return b.top>=0 && b.bottom<=innerHeight && el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
            }''')
    reopen()
    page.get_by_text(PALACE,exact=True).first.click()
    page.get_by_text('موعدك الثابت',exact=True).wait_for()
    assert page.get_by_role('button',name='معاينة حذف الزيارة').count()==0
    click('رجوع إلى البرنامج')
    start()
    click('احتفظ بالبرنامج الحالي')
    check('remove-declined',garden,market,'لم يُحذف النشاط')
    if not drop:
        key='rihla.partial.removal.'+saved_id
        before=list(posts)
        page.evaluate("key=>sessionStorage.setItem(key,'{broken')",key)
        reopen()
        check('broken-reference','تعذّر قراءة مرجع التعديل السابق')
        page.route(BASE+'/trips/'+saved_id+'/model',lambda r:r.abort('connectionreset'),times=1)
        click('فتح أحدث نسخة')
        check('broken-offline','بقي المرجع محفوظًا')
        assert page.evaluate('key=>sessionStorage.getItem(key)',key)=='{broken'
        click('فتح أحدث نسخة')
        check('broken-recovered','فُتحت أحدث نسخة',PALACE,'14:30')
        assert page.evaluate('key=>sessionStorage.getItem(key)',key) is None
        assert posts==before, 'recovering damaged storage must never submit an edit'
    start()
    lost=[]
    def interrupt(route):
        response=route.fetch(max_redirects=0)
        assert response.status==200
        lost.append(response.json())
        route.abort('connectionreset')
    if drop:
        page.route(BASE+base+'decide',interrupt)
    click('اعتمد حذف الزيارة')
    if drop:
        check('remove-lost','تعذّر تأكيد النتيجة')
        assert len(lost)==1 and lost[0]['revision']==3
        reopen()
        check('remove-pending','نتيجة طلب التعديل')
        def wrong_receipt(route):
            route.fulfill(json={**lost[0],'tripId':'11111111-1111-4111-8111-111111111111'})
        page.route(BASE+base+'recover',wrong_receipt,times=1)
        click('تحقّق من نتيجة الحفظ')
        check('remove-mismatch','تعذّر تأكيد النتيجة')
        assert 'حُذفت الزيارة' not in page.locator('body').inner_text()
        with page.expect_response(lambda r:r.url==BASE+base+'recover') as receipt:
            click('تحقّق من نتيجة الحفظ')
        assert receipt.value.json()==lost[0]
    check('remove-saved','حُذفت الزيارة',market,'13:30')
    assert garden not in page.locator('body').inner_text()
    with page.expect_response(lambda r:r.url==BASE+'/trips/'+saved_id+'/model') as model:
        reopen()
    trip=model.value.json()
    assert trip['id']==saved_id and trip['revision']==3
    assert trip['referencePlan']['days'][0]['visits'][2]['start']==870
    assert trip['referencePlan']['days'][1]['legs'][0]['durationMinutes'] is None
    check('remove-palace',PALACE,'14:30')
    page.get_by_text('اليوم 2',exact=False).first.click()
    check('remove-reopened',market,'13:30','انتقال غير متحقق')
    assert garden not in page.locator('body').inner_text()
    assert posts.count('/itineraries/jobs')==1
    assert posts.count(base+'preview')==2 and posts.count(base+'decide')==2
    assert posts.count(base+'recover')==2*int(drop)
    print('removal OK, retry:',drop)


def exercise(browser,width,drop=False):
    prefix=f"{width}-{'retry' if drop else 'normal'}"
    with subprocess.Popen(['node','scripts/device-fixture.mjs','--reference-partial'],stdout=subprocess.PIPE,text=True) as proc:
        try:
            token=next(line.split(': ',1)[1].strip() for line in proc.stdout if line.startswith('Temporary fixture token'))
            page=browser.new_page(viewport={'width':width,'height':844},locale='ar-SA')
            page.set_default_timeout(9000)
            page.clock.set_fixed_time('2026-12-15T12:00:00Z')
            errors=[]
            approvals=[]
            committed=[]
            def route(r):
                if not r.request.url.startswith(BASE+'/'):
                    return r.abort()
                path=unquote(urlsplit(r.request.url).path)
                # Simulate an inbox update after saving Madrid. No provider or mailbox.
                if approvals and path=='/me/booking-inbox' and r.request.method=='GET':
                    inbox=json.loads(Path('contracts/examples/proposed/booking-inbox.json').read_text())
                    inbox['items'][0]['extracted']['method']='model_extraction'
                    if drop:
                        inbox['items'][0]['reportedState']='reported_cancelled'
                    return r.fulfill(json=inbox)
                if r.request.method=='POST' and path.endswith('/approve'):
                    approvals.append((path,r.request.post_data_json))
                    if drop and len(approvals)==1:
                        reply=r.fetch(max_redirects=0)
                        assert reply.status==201
                        committed.append(reply.json()['trip']['id'])
                        return r.abort('connectionreset')
                f=(ROOT/('index.html' if path=='/' else path[1:])).resolve()
                if f.is_relative_to(ROOT) and f.is_file():
                    return r.fulfill(path=f)
                return r.continue_()
            page.route('**/*',route)
            page.on('pageerror',lambda error: errors.append(str(error).replace(token,'[redacted]')[:180]))
            page.goto(BASE)
            connect(page,token)
            posts=[]
            page.on('request',lambda req: posts.append(urlsplit(req.url).path) if req.method=='POST' else None)
            if not drop:
                home_checks(page,width)
                assert not posts, 'entry must not start generation'
            fill(page)
            def check(stage,*labels):
                for label in labels:
                    page.get_by_text(label,exact=False).first.wait_for()
                body=page.locator('body').inner_text()
                assert 'null' not in body and 'undefined' not in body
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                page.screenshot(path=OUT/f'{prefix}-{stage}.png')
                assert not errors, errors
                print(prefix,stage,'OK')
            check('plan',PALACE,'14:30','انتقال غير متحقق','حديقة الريتيرو','غير جاهزة للتنفيذ')
            hours=page.get_by_text('09:00–19:00',exact=False).first
            assert hours.evaluate("""el => {
                const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
                const x = text => {
                    const start = node.data.indexOf(text);
                    if (start < 0) throw Error('missing clock');
                    const range = document.createRange();
                    range.setStart(node,start);
                    range.setEnd(node,start+5);
                    return range.getBoundingClientRect().left;
                };
                return x('09:00') < x('19:00');
            }"""), 'reversed day hours'
            page.get_by_text('انتقال غير متحقق',exact=True).first.evaluate("el=>el.scrollIntoView({block:'center'})")
            page.screenshot(path=OUT/f'{prefix}-gap.png')
            page.get_by_text('معاينة حذف زيارة مرنة',exact=False).wait_for()
            page.get_by_role('checkbox',name='أفهم').click()
            if drop:
                page.get_by_role('button',name='احفظ كمسودة').click()
                check('lost','تعذر تأكيد الحفظ')
                message=page.get_by_text('تعذر تأكيد الحفظ',exact=False).first
                assert message.evaluate("""el => {
                    const box=el.getBoundingClientRect();
                    return box.top>=0 && box.bottom<=innerHeight &&
                        el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
                }"""), 'save warning hidden'
                assert len(committed)==1
                page.get_by_role('checkbox',name='أفهم').click()
            with page.expect_response(lambda r:r.request.method=='POST' and 'approve' in r.url) as response:
                page.get_by_role('button',name='احفظ كمسودة').click()
            assert response.value.request.post_data_json['saveMode']=='draft'
            assert response.value.json()['readiness']=='draft'
            assert response.value.json()['bookingExecuted'] is False
            saved_id=response.value.json()['trip']['id']
            if drop:
                assert approvals[0]==approvals[1]
                assert committed==[saved_id]
            check('saved',PALACE,'14:30','انتقال غير متحقق')
            page.get_by_role('button',name='رجوع إلى رحلاتي').click()
            check('list','افتح البرنامج','مسودة · فيها انتقال غير متحقق')
            page.get_by_text('افتح البرنامج',exact=True).first.click()
            check('reopened',PALACE,'14:30','انتقال غير متحقق')
            page.get_by_text('اليوم 2',exact=False).first.click()
            def visit_and_return():
                page.get_by_text('حديقة الريتيرو',exact=True).first.click()
                check('activity','حديقة الريتيرو','معاينة حذف الزيارة','افتح في الخرائط','مسودة، غير جاهزة للتنفيذ')
                assert 'هذا النشاط غير متحقق' not in page.locator('body').inner_text()
                back=page.get_by_role('button',name='رجوع إلى البرنامج')
                title=page.get_by_text('حديقة الريتيرو',exact=True).first
                assert title.bounding_box()['y']-back.bounding_box()['y'] < 110
                page.get_by_role('button',name='رجوع إلى البرنامج').click()
                check('return-day','حديقة الريتيرو')
                page.get_by_text('اليوم 1',exact=False).first.click()
                check('return-palace',PALACE,'14:30','انتقال غير متحقق')
                page.get_by_text(PALACE,exact=True).first.click()
                check('palace-detail',PALACE,'14:30','موعدك الثابت','الانتقال إلى هذا النشاط غير متحقق')
                assert 'الانتقال بعد هذا النشاط' not in page.locator('body').inner_text()
                back.click()
                page.get_by_text('غداء في حي لاس لتراس',exact=True).first.click()
                check('lunch-detail','الانتقال بعد هذا النشاط غير متحقق')
                assert 'الانتقال إلى هذا النشاط' not in page.locator('body').inner_text()
                back.click()
            check('second','حديقة الريتيرو')
            if not drop:
                visit_and_return()
            page.get_by_role('tab',name='البداية').click()
            check('home','مسودة · فيها انتقال غير متحقق')
            if drop:
                assert page.get_by_text('وصلنا حجز طيرانك',exact=True).count()==0
            else:
                booking_entry(page,width)
            page.get_by_role('tab',name='الآن').click()
            check('now',PALACE,'14:30','غير جاهزة للتنفيذ')
            assert 'انطلق' not in page.locator('body').inner_text()
            if drop:
                with page.expect_response(lambda r:r.url==BASE+'/me/trips') as listing:
                    page.reload()
                    connect(page,token)
                summary,=listing.value.json()['trips']
                assert summary['id']==saved_id
                assert summary['readiness']=='draft' and summary['referencePlanVersion']==3
                assert summary['unverifiedLegCount']==1
                page.get_by_role('tab',name='رحلاتي').click()
                page.get_by_text('افتح البرنامج',exact=True).first.click()
                check('reload',PALACE,'14:30','انتقال غير متحقق')
                page.get_by_text('اليوم 2',exact=False).first.click()
                check('reload-second','حديقة الريتيرو')
                visit_and_return()
            if not drop:
                lodging_entry(page,token,width,hotel_inbox)
            assert posts.count('/itineraries/jobs')==1
            assert sum(path.endswith('/approve') for path in posts)==1+int(drop)
            assert len(posts)==2+int(drop)
            removal_checks(page,token,check,drop,posts,saved_id)
            # Read-only replay of a conditional plan on the saved-day screen.
            before=list(posts)
            def conditional(route):
                if route.request.method!='GET':
                    return route.fallback()
                response=route.fetch(max_redirects=0)
                model=response.json()
                plan=json.loads(Path('contracts/examples/proposed/reference-plan.json').read_text())['plan']
                day=plan['days'][0]
                day['preliminaryOptions'][0].update(title='13:30–15:45 | معرض الحرف',proposedStart=810)
                plan['issues'].append(dict(dayId=day['id'],activityId=None,code='LEG_REVIEW_REQUIRED',
                                           note='مراجعة الانتقالات',requiresTravelerInput=False))
                model['referencePlan']=plan
                route.fulfill(json=model)
            page.route(BASE+'/trips/'+saved_id+'/model',conditional)
            page.reload()
            connect(page,token)
            page.get_by_role('tab',name='رحلاتي').click()
            page.get_by_text('افتح البرنامج',exact=True).first.click()
            note=page.get_by_text('خيار مبدئي خارج الجدول',exact=False).first
            note.scroll_into_view_if_needed()
            check('conditional','معرض الحرف','وقت مقترح','الانتقالات تحتاج إلى مراجعة')
            assert note.inner_text().count('13:30')==1 and '15:45' not in note.inner_text()
            page.get_by_text('اليوم 2',exact=False).first.click()
            note.wait_for(state='detached')
            assert 'الانتقالات تحتاج إلى مراجعة' not in page.locator('body').inner_text()
            assert posts==before
            print(prefix,'isolated day OK')
            assert not errors, errors
        except Exception:
            if 'page' in locals():
                print(page.locator('body').inner_text()[-950:].replace(token,'[redacted]'))
            raise
        finally:
            proc.terminate()
            if 'page' in locals():
                page.close()


hotel_inbox=json.loads(subprocess.check_output([
    'node','--input-type=module','-e',
    "import {lodgingSnapshots} from './tests/ui-lodging-inbox.mjs'; console.log(JSON.stringify(await lodgingSnapshots()))"
],text=True))

with sync_playwright() as pw:
    app=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or shutil.which('google-chrome'))
    print(app.version)
    for width in (390,320):
        exercise(app,width,True)
        exercise(app,width)
    app.close()
