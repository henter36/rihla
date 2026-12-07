import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {relativeTime, sectionsFor, rolesText, reviewQueue, metricCards, alertRows} from '../admin/console-model.mjs';

const NOW = Date.parse('2027-01-03T12:00:00Z');
const metricsExample = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/admin-metrics.json', import.meta.url), 'utf8'));

test('relative time in Arabic, past and future', () => {
  assert.equal(relativeTime(NOW - 30_000, NOW), 'الآن');
  assert.equal(relativeTime(NOW - 2 * 60_000, NOW), 'منذ دقيقتين');
  assert.equal(relativeTime(NOW - 5 * 3_600_000, NOW), 'منذ 5 ساعات');
  assert.equal(relativeTime('2027-01-10T12:00:00.000Z', NOW), 'بعد 7 أيام');
  assert.equal(relativeTime(NOW - 15 * 86_400_000, NOW), 'منذ 15 يومًا');
  assert.equal(relativeTime('not a date', NOW), 'غير معروف');
});

test('sidebar sections follow server roles only', () => {
  assert.deepEqual(sectionsFor({library: {roles: ['library_approver']}, support: null}).map(s => s.id), ['overview', 'queue', 'library']);
  assert.deepEqual(sectionsFor({library: null, support: {roles: ['support_dispatch']}}).map(s => s.id), ['overview', 'queue', 'support']);
  assert.deepEqual(sectionsFor({library: {roles: ['library_audit']}, support: {roles: ['support_audit']}}).map(s => s.id), ['overview', 'library', 'support', 'audit']);
  assert.equal(rolesText({library: {roles: ['library_editor']}, support: {roles: ['support']}}), 'محرر المكتبة · دعم');
  assert.equal(rolesText({library: {roles: ['metrics_read']}, support: null}), 'قراءة المؤشرات');
});

test('review queue: Arabic labels, no raw ids, dual approval explained', () => {
  const me = 'editor-1';
  const drafts = {items: [
    {id: 'd1', editorId: me, kind: 'venue', status: 'pending', observation: {name: 'Synthetic museum', city: 'City'}, conflicts: {blocking: false}, expiresAt: '2027-01-10T12:00:00.000Z'},
    {id: 'd2', editorId: 'someone', kind: 'venue', status: 'pending', observation: {name: 'Park'}, conflicts: {blocking: true}, expiresAt: '2027-01-04T12:00:00.000Z'},
    {id: 'd3', editorId: 'someone', kind: 'venue', status: 'approved', observation: {name: 'Done'}},
  ]};
  const cases = {cases: [{id: 'c1', status: 'pending', category: 'route', priority: 'high', createdAt: NOW - 3_600_000}, {id: 'c2', status: 'active', category: 'route'}]};
  const rows = reviewQueue({drafts, cases, me, now: NOW});
  assert.deepEqual(rows.map(r => r.title), ['Synthetic museum', 'Park', 'التنقل']);
  assert.equal(rows[0].who, 'قدّمته أنت');
  assert.equal(rows[0].blocked, 'يحتاج معتمدًا غيرك');
  assert.equal(rows[1].blocked, 'يوجد تعارض يجب حله');
  assert.equal(rows[0].when, 'ينتهي بعد 7 أيام');
  assert.equal(rows[2].detail, 'أولوية عالية · بانتظار الإسناد');
  assert.doesNotMatch(JSON.stringify(rows.map(({id, href, ...r}) => r)), /editor-1|someone|\d{4}-\d{2}-\d{2}|pending|route|high/);
});

test('metrics: unserved endpoint vs measured vs unmeasured', () => {
  assert.ok(metricCards(null).every(c => c.value === 'غير متاح بعد' && !c.measured));
  const fromExample = metricCards(metricsExample);
  assert.ok(fromExample.every(c => c.value === 'غير مقاس'), 'null metrics are never shown as numbers');
  const measured = metricCards({metrics: {errorsPer100Stops: {value: 1.4, target: 2}, bookingExtractionAccuracy: {value: 0.951, target: 0.95}}});
  assert.equal(measured[0].value, '1.4'); assert.equal(measured[0].target, 'الهدف 2');
  assert.equal(measured[2].value, '95%');
  assert.equal(alertRows(metricsExample).length, metricsExample.alerts.length);
  assert.deepEqual(alertRows(null), []);
});

test('console markup: RTL Arabic, no inline script or style, CSP-friendly', () => {
  const html = readFileSync(new URL('../admin/console.html', import.meta.url), 'utf8');
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.doesNotMatch(html, /<script(?![^>]*src=)|\sstyle="|\son[a-z]+="/);
  const js = readFileSync(new URL('../admin/console.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(js, /innerHTML|localStorage|sessionStorage|eval\(/);
});

test('trip-draft quality lives in the admin console, not the traveler app (#300)', async () => {
  const {qualityCards, auditRows, validItineraryId} = await import('../admin/console-model.mjs');
  const {assertSchema} = await import('./contract-response-check.mjs');
  const ex = n => JSON.parse(readFileSync(new URL(`../contracts/examples/proposed/${n}.json`, import.meta.url), 'utf8'));
  const quality = ex('generation-quality'), audit = ex('generation-audit');
  assertSchema('GenerationQuality', quality);
  assertSchema('GenerationAudit', audit);
  assertSchema('GenerationAudit', {...audit, routeReadiness: null, entranceRoute: null, sourceReadiness: null});
  assert.deepEqual(qualityCards(quality).map(c => [c.label, c.value, c.sub]), [
    ['مسودات رحلات جديدة', '48', null],
    ['مسودات رُوجعت مساراتها', '65%', '31 من 48'],
    ['اعتماد منعه تدقيق الجدول', '5', 'من 27 محاولة اعتماد'],
    ['أنشطة لها مصدر مسجّل', '59%', '171 من 290'],
    ['جلسات تصريح منظمها مؤيَّد', '24', null],
    ['زيارات بتقدير ضوء النهار', '19', null],
    ['وجهات بسجل مصادر مهيأ', '63%', 'ملف سجل غير صالح: 1'],
  ]);
  assert.deepEqual(qualityCards(null), []);
  const rows = auditRows(audit);
  assert.equal(rows.find(r => r.label === 'تدقيق الجدول').warn, true);
  assert.equal(rows.find(r => r.label === 'محطات رُوجعت انتقالاتها').value, '5 من 9');
  assert.equal(auditRows({...audit, routeReadiness: null}).find(r => r.label === 'محطات رُوجعت انتقالاتها').value, 'لم تُراجع للنسخة الحالية');
  assert.equal(rows.at(-1).value, 'غير مؤكدة (لا يثبتها أي تدقيق هنا)');
  assert.equal(validItineraryId(audit.itineraryId), true);
  assert.equal(validItineraryId('../../admin/metrics'), false);
  const js = readFileSync(new URL('../admin/console.mjs', import.meta.url), 'utf8');
  assert.match(js, /admin\\\/itineraries\\\/\[0-9a-f-\]\{36\}\\\/audit/, 'only a UUID-shaped audit path is allowed');
  // The traveler app never reads these.
  for (const f of ['mobile/ui/AppShell.js', 'mobile/ui/new-trip-model.cjs', 'mobile/ui/edit-model.cjs']) {
    assert.doesNotMatch(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /generation-quality|\/audit\b|sourceReadiness|scheduleGate/);
  }
});
