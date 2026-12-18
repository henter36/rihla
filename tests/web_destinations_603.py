"""Run against a development or traveler web export. Network replies are entirely synthetic.
python tests/web_destinations_603.py <export-folder> [--local-start]
"""
import sys
from playwright.sync_api import expect
from web_fixture_603 import WEB, run

LOCAL = '--local-start' in sys.argv

def verify(page, calls, click):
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


if __name__ == '__main__':
    run(verify)
