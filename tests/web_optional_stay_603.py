"""Use the development web export with intercepted HTTP and local sample days.

For --whole use a separate test export. In a disposable copy only, append
the following to mobile/ui/api-source.cjs before exporting. This adapter
has no real endpoint. Playwright intercepts all requests and blocks egress.

module.exports.createApiSource=options=>{
 const source=createApiSource(options);
 source.acceptWholeJob=body=>source.post('/__test__/whole',body);
 return source;
};
"""
from functools import partial
import json
import re
import sys
import subprocess
from pathlib import Path
from playwright.sync_api import expect
from web_fixture_603 import API, WEB, REPLIES, run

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


def check_model_input(body):
    # Use the real #708 server entry point. Only its external provider is replaced.
    script = """
    import {readFileSync} from 'node:fs';
    import {runWholeReferenceTaskFixture} from './server/reference-whole-task-fixture.mjs';
    const calls=[];
    const fetcher=async(_url,options)=>{
      const request=JSON.parse(options.body);
      calls.push(JSON.parse(request.input));
      return {ok:true,json:async()=>({status:'completed',output:[]})};
    };
    await runWholeReferenceTaskFixture(JSON.parse(readFileSync(0,'utf8')),
      {fetcher,readOwnedAppointments:()=>[]});
    process.stdout.write(JSON.stringify(calls));
    """
    [payload] = json.loads(subprocess.check_output(
        ['node', '--input-type=module', '-e', script], cwd=PROJECT,
        input=json.dumps(body).encode(), timeout=15))
    for key in ('origin', 'destination', 'startDate', 'endDate', 'travelers'):
        assert payload[key] == body[key]
    assert payload['ownedAppointments'] == []
    assert all(payload['planning'][key] is None for key in ('basePlace', 'zone', 'mobility'))
    assert 'consent' not in payload and 'requestId' not in payload


def verify(page, calls, click, *, with_stay, whole=False):
    sent = []
    approvals = []
    drafts = {}
    REPLIES['/me/trips'] = {'trips': []}

    def itineraries(route):
        req = route.request
        headers = {'Access-Control-Allow-Origin': WEB, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
                   'Access-Control-Allow-Headers': req.headers.get('access-control-request-headers', 'authorization')}
        if req.method == 'OPTIONS':
            return route.fulfill(status=204, headers=headers)
        op = req.url.split('/')[-1]
        if op == 'request-id':
            return route.fulfill(headers=headers, json={'requestId': REQUEST})
        if op == ('whole' if whole else 'jobs') and req.method == 'POST':
            sent.append(req.post_data_json)
            if whole:
                check_model_input(sent[-1])
            return route.fulfill(status=202, headers=headers, json={'requestId': REQUEST, 'status': 'draft_ready'})
        if whole and op == 'approve' and req.method == 'POST':
            assert req.url == API + '/itineraries/' + REQUEST + '/approve'
            approvals.append(req.post_data_json)
            receipt = save_example(sent[-1], approvals[-1], drafts[REQUEST])
            return route.fulfill(headers=headers, json=receipt)
        if op == REQUEST and req.method == 'GET':
            drafts[REQUEST] = journey_draft(sent[-1]) if whole else draft(sent[-1])
            return route.fulfill(headers=headers, json=drafts[REQUEST])
        return route.abort()

    def label(title):
        return page.get_by_label(title, exact=True)

    def button(title):
        return page.get_by_role('button', name=title, exact=True)

    page.route(API + '/itineraries/**', itineraries)
    if whole:
        page.route(API + '/__test__/whole', itineraries)
    page.goto(WEB)
    label('إلى أين؟').fill('مدريد وإشبيلية' if whole else 'إسطنبول')
    click('ابدأ')
    page.get_by_text('تاريخ أو تاريخان', exact=True).click()
    click('الشهر التالي')
    dates = page.get_by_role('button', name=re.compile(r'^\d{4}-\d{2}-\d{2}$'))
    start, end = [dates.nth(i).get_attribute('aria-label') for i in (2, 5 if whole else 4)]
    click(start)
    click(end)
    click('متابعة الطلب')
    page.get_by_placeholder('رمز الاختبار المؤقت').fill('rihla-fixture-webcheck')
    click('اتصل بالخادم')
    click('أعدّ رحلتي')
    stay = label('المبيت (اختياري)')
    point = label('نقطة بداية اليوم والعودة')
    expect(stay).to_have_value('')
    if whole:
        expect(point).to_have_count(0)
        label('مدينة المغادرة').fill('الرياض')
        click('اقترح البرنامج')
        expect(page.get_by_text('خيارات المبيت لهذه الليلة', exact=True)).to_be_visible()
        assert len(sent) == 1 and sent[0]['planning'] == {}
        assert sent[0]['fixedAppointments'] == []
        assert sent[0]['activityPreferences'] == {'interests': []}
        assert sent[0]['origin'] == 'الرياض' and sent[0]['endDate'] == end
        assert 'مطار الوصول الاصطناعي' in page.locator('body').inner_text()
        expect(page.get_by_text('الذهاب · طيران', exact=False)).to_be_visible()
        page.get_by_role('tab', name=re.compile('^اليوم 3 ')).click()
        expect(page.get_by_text('بديل · طيران', exact=False)).to_be_visible()
        assert 'مبيت إشبيلية' in page.locator('body').inner_text()
        assert 'مبيت مدريد' not in page.locator('body').inner_text()
        page.get_by_role('tab', name=re.compile('^اليوم 4 ')).click()
        expect(page.get_by_text('العودة · طيران', exact=False)).to_be_visible()
        expect(page.get_by_text('خيارات المبيت لهذه الليلة')).to_have_count(0)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        verify_readback(page, click, calls, approvals, sent)
        return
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


def save_example(body, approval, draft):
    # Synthetic approval and reads only. Use the submitted draft, never a second generation.
    example = json.loads((PROJECT / 'contracts/examples/proposed/reference-journey-envelopes.json').read_text())
    assert approval == example['approve']
    receipt = example['saved']
    assert receipt['trip']['id'] == draft['trip']['id']
    summary = example['summary']
    summary.update(destination=body['destination'], startDate=body['startDate'], endDate=body['endDate'],
                   travelers=body['travelers'])
    summary['stages']['plan'] = {'done': 4, 'total': 4}
    REPLIES['/me/trips'] = {'trips': [summary]}
    REPLIES['/trips/' + summary['id'] + '/model'] = {
        'kind': summary['kind'], **receipt['trip'], 'journey': draft['journey']}
    return receipt


def verify_readback(page, click, calls, approvals, sent):
    page.get_by_role('checkbox').click()
    click('احفظ الرحلة')
    back = page.get_by_text('→ رحلاتي', exact=True)
    expect(back).to_be_visible()
    assert len(approvals) == 1
    model = API + '/trips/' + REPLIES['/me/trips']['trips'][0]['id'] + '/model'
    expect(page.get_by_text('الذهاب · طيران', exact=False)).to_be_visible()
    before = calls.count(('GET', model))
    assert before >= 1
    page.reload()
    click('إعدادات التطوير')
    page.get_by_placeholder('عنوان خادم الاختبار').fill(API)
    click('متابعة')
    page.get_by_placeholder('رمز الاختبار المؤقت').fill('rihla-fixture-webcheck')
    click('اتصل بالخادم')
    click('افتح الواجهة الجديدة على هذا الخادم')
    click('عرض البرنامج')
    expect(back).to_be_visible()
    back.click()
    click('افتح البرنامج')
    expect(page.get_by_text('الذهاب · طيران', exact=False)).to_be_visible()
    page.get_by_text('اليوم 3', exact=True).click()
    expect(page.get_by_text('بديل · طيران', exact=False)).to_be_visible()
    assert 'مبيت إشبيلية' in page.locator('body').inner_text()
    assert calls.count(('GET', model)) >= before + 2
    assert len(sent) == len(approvals) == 1


def journey_draft(body):
    from datetime import date
    sample = json.loads((PROJECT / 'contracts/examples/proposed/reference-whole-journey-v2.json').read_text())['draft']
    shift = date.fromisoformat(body['startDate']) - date.fromisoformat(sample['journey']['startDate'])
    # Test-only response for an eligible draft. The published example remains read-only.
    sample['canApprove'] = True
    sample['expiresAt'] = body['startDate'] + 'T00:00:00Z'
    sample['journey']['travelers'] = body['travelers']
    return json.loads(re.sub(r'2026-12-2[2-5]', lambda m: (date.fromisoformat(m[0]) + shift).isoformat(), json.dumps(sample)))


if '--whole' in sys.argv:
    run(partial(verify, with_stay=False, whole=True))
else:
    for known_stay in (False, True):
        run(partial(verify, with_stay=known_stay))
