"""Run against a development or traveler web export. Network replies are entirely synthetic.
python tests/web_start_603.py <export-folder> [--traveler]
"""
import sys
from playwright.sync_api import expect
from web_fixture_603 import API, WEB, run

TRAVELER = '--traveler' in sys.argv

def verify(page, calls, click):
    def check_values():
        expect(page.get_by_label('إلى أين؟', exact=True)).to_have_value('مدريد')
        expect(page.get_by_label('الانطلاق من', exact=True)).to_have_value('الرياض')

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


if __name__ == '__main__':
    run(verify)
