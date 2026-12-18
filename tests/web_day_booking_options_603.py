"""Run the dev web export against synthetic HTTP responses only."""
import json
from pathlib import Path
from playwright.sync_api import expect
from web_fixture_603 import API, WEB, REPLIES, run

EXAMPLES = Path(__file__).resolve().parents[1] / 'contracts/examples/proposed'


def example(name):
    return json.loads((EXAMPLES / (name + '.json')).read_text(encoding='utf8'))


def verify(page, calls, click):
    model = example('reference-journey-envelopes')['model']
    trip_id = model['id']
    trip = example('me-trips')['trips'][0]
    trip.update(id=trip_id, startDate='2026-12-22', endDate='2026-12-23', destination='رحلة الاختبار')
    prefix = '/trips/' + trip_id
    gaps = example('trip-gaps')
    gaps['tripId'] = trip_id
    flight, night = gaps['items']
    flight.update(detail='لم تسجّل حجز الوصول بعد.')
    flight['options'][0].update(title='طيران تجريبي مباشر')
    night.update(dayIds=['d1'], detail='ليلة اليوم الأول دون حجز مسجل.')
    night['options'][0].update(detail='قرب أنشطة اليوم الأول', url=None)
    REPLIES.update({'/me/trips': {'trips': [trip]}, prefix+'/model': model, prefix+'/gaps': gaps})
    page.goto(WEB)
    click('إعدادات التطوير')
    page.get_by_placeholder('عنوان خادم الاختبار').fill(API)
    click('متابعة')
    page.get_by_placeholder('رمز الاختبار المؤقت').fill('rihla-fixture-webcheck')
    click('اتصل بالخادم')
    click('افتح الواجهة الجديدة على هذا الخادم')
    click('عرض البرنامج')
    def label(value):
        return page.get_by_text(value, exact=True)

    def first_day():
        for title in ['طيران تجريبي مباشر', 'فندق في السلطان أحمد', 'فندق في كاراكوي',
                      'نحو 1,450 ريال', 'نحو 520 ريال', 'موعد ثابت من المسافر']:
            expect(label(title)).to_be_visible()
        expect(label('افتح لدى المزوّد')).to_have_count(2)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    first_day()
    label('اليوم 2').click()
    expect(label('جولة ذاتية في مركز المدينة')).to_be_visible()
    expect(label('ما ينقص الرحلة')).to_have_count(0)
    label('اليوم 1').click()
    first_day()
    for response in [dict(gaps, tripId='other'), dict(gaps, items=[]), None]:
        label('→ رحلاتي').click()
        if response is None:
            del REPLIES[prefix+'/gaps']
        else:
            REPLIES[prefix+'/gaps'] = response
        click('افتح البرنامج')
        expect(label('موعد ثابت من المسافر')).to_be_visible()
        expect(label('ما ينقص الرحلة')).to_have_count(0)
    assert calls.count(('GET', API+prefix+'/gaps')) == 4
    assert all(method in ('GET', 'OPTIONS') and url.startswith(API+'/') for method, url in calls)


run(verify)
