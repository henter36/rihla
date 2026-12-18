"""Run on an Expo development web export with the synthetic preview only."""
from playwright.sync_api import expect
from web_fixture_603 import WEB, run


def verify(page, calls, click):
    def text(label):
        return page.get_by_text(label, exact=True)

    def search(term):
        page.get_by_label('ابحث عن مكان', exact=True).fill(term)
        click('ابحث')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    page.goto(WEB)
    click('إعدادات التطوير')
    click('معاينة الواجهة الجديدة')
    click('عرض البرنامج')
    click('أضف مكانًا')
    expect(page.get_by_role('heading', level=1, name='أضف مكانًا لرغباتك')).to_be_visible()
    search('غير موجود')
    expect(text('لم نجد نتائج. جرّب اسمًا آخر أو اكتب اسم الحي.')).to_be_visible()
    expect(text('أضف للرغبات')).to_have_count(0)
    search('متحف')
    expect(text('في رغباتك')).to_have_count(1)
    expect(text('ساحة الميناء، إسطنبول')).to_be_visible()
    click('أضف للرغبات')
    expect(text('متحف البحر')).to_be_visible()
    click('أضف مكانًا')
    search('متحف البحر')
    expect(text('في رغباتك')).to_be_visible()
    expect(text('أضف للرغبات')).to_have_count(0)
    click('→ قائمة الرغبات')
    text('جد له وقتًا').last.click()
    click('اسمح بالتحقق لهذا المكان')
    expect(page.get_by_role('button', name='اعتمد هذا الموعد')).to_be_enabled()
    click('إلغاء')
    text('إزالة').last.click()
    expect(text('متحف البحر')).to_have_count(0)
    text('جد له وقتًا').last.click()
    expect(page.get_by_role('heading', level=1, name='حدّد المكان')).to_be_visible()
    expect(page.get_by_label('ابحث عن مكان', exact=True)).to_have_value('جولة بحرية عند الغروب')
    click('ابحث')
    click('اعتمد هذا المكان')
    click('اسمح بالتحقق لهذا المكان')
    expect(page.get_by_role('button', name='اعتمد هذا الموعد')).to_be_disabled()
    expect(text('جد له وقتًا بدلًا منه')).to_be_visible()
    click('إلغاء')
    expect(text('حدّد المكان')).to_have_count(0)
    expect(page.get_by_text('إن سمح الطقس')).to_be_visible()
    click('أضف مكانًا')
    search('متحف البحر')
    click('أضف للرغبات')
    text('جد له وقتًا').last.click()
    click('اسمح بالتحقق لهذا المكان')
    click('اعتمد هذا الموعد')
    click('اعتمد التعديل')
    text('قائمة الرغبات').wait_for()
    expect(text('متحف البحر')).to_have_count(1)
    text('→ رحلاتي').click()
    click('افتح البرنامج')
    expect(text('متحف البحر')).to_have_count(1)
    expect(text('قائمة الرغبات')).to_be_visible()
    schedule, wishes = page.locator('body').inner_text().split('قائمة الرغبات')
    assert 'متحف البحر' in schedule and 'متحف البحر' not in wishes
    assert 'الوصول والراحة' in schedule and 'مثبّت' in schedule
    assert 'جولة بحرية عند الغروب' in wishes and 'إن سمح الطقس' in wishes
    assert not calls, calls


run(verify)
