import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import tokens from '../mobile/ui/tokens.cjs';
import nav from '../mobile/ui/nav-policy.cjs';
import f from '../mobile/ui/format.cjs';
import vm from '../mobile/ui/view-models.cjs';

const ex = n => JSON.parse(readFileSync(new URL(`../contracts/examples/proposed/${n}.json`, import.meta.url), 'utf8'));

// WCAG relative luminance / contrast
const lum = hex => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('every declared text/background token pair meets WCAG AA 4.5:1', () => {
  for (const [fg, bg] of tokens.contrastPairs) {
    const r = ratio(tokens.color[fg], tokens.color[bg]);
    assert.ok(r >= 4.5, `${fg} on ${bg} = ${r.toFixed(2)}`);
  }
});

test('three fixed destinations in RTL order', () => {
  assert.deepEqual(nav.DESTINATIONS.map(d => d.id), ['trips', 'now', 'account']);
});
test('app opens on Now only during a trip, and respects an override', () => {
  for (const p of ['none', 'planning', 'before', 'after']) assert.equal(nav.initialDestination(p), 'trips');
  assert.equal(nav.initialDestination('during'), 'now');
  assert.equal(nav.initialDestination('during', 'account'), 'account');
  assert.equal(nav.initialDestination('before', 'bogus'), 'trips');
});
test('badge label: hidden at 0, caps at +9', () => {
  assert.equal(nav.badgeLabel(0), null);
  assert.equal(nav.badgeLabel(3), '3');
  assert.equal(nav.badgeLabel(9), '9');
  assert.equal(nav.badgeLabel(12), '+9');
});
test('assistant shows everywhere except account', () => {
  assert.equal(nav.showsAssistant('account'), false);
  assert.equal(nav.showsAssistant('trips'), true);
});
test('focus trip: during > soonest before > planning > latest after', () => {
  const t = (id, phase, startDate, endDate) => ({id, phase, startDate, endDate});
  assert.equal(nav.focusTrip([t('a', 'after', '2026-01-01', '2026-01-05'), t('b', 'before', '2027-02-01'), t('c', 'before', '2026-12-19')]).id, 'c');
  assert.equal(nav.focusTrip([t('c', 'before', '2026-12-19'), t('d', 'during', '2026-12-01')]).id, 'd');
  assert.equal(nav.focusTrip([]), null);
});

test('Arabic dates and counts, never raw ISO', () => {
  assert.equal(f.dayDate('2026-12-20'), 'الأحد 20 ديسمبر');
  assert.equal(f.dateRange('2026-12-19', '2026-12-23'), '19 – 23 ديسمبر');
  assert.equal(f.dateRange('2026-12-30', '2027-01-02'), '30 ديسمبر – 2 يناير');
  assert.equal(f.inDays(15), 'بعد 15 يومًا');
  assert.equal(f.inDays(3), 'بعد 3 أيام');
  assert.equal(f.inDays(2), 'بعد يومين');
  assert.equal(f.inDays(1), 'غدًا');
  assert.equal(f.tripLength('2026-12-19', '2026-12-23'), '5 أيام');
  assert.equal(f.clock(700), '11:40');
  assert.equal(f.dayDate('2026-02-30'), null);
});

test('Trips view from contract examples: badge equals actions, stages, CTAs', () => {
  const v = vm.tripsView({trips: ex('me-trips'), actions: ex('trip-actions'), today: '2026-12-04'});
  assert.equal(v.focus.title, 'إسطنبول');
  assert.equal(v.focus.countdown, 'بعد 15 يومًا');
  assert.equal(v.badge, String(v.actions.length));
  assert.deepEqual(v.warnings, []);
  assert.deepEqual(v.focus.stages.map(s => [s.id, s.state]), [['plan', 'done'], ['book', 'current'], ['link', 'todo'], ['manage', 'todo']]);
  assert.equal(v.focus.stages[1].caption, '4 من 9 محجوزة');
  assert.equal(v.focus.stages[2].caption, 'تأكيدان بالانتظار');
  assert.equal(v.focus.secondaryCta, 'أكمل الحجز (5)');
  assert.deepEqual(v.actions.map(a => a.cta), ['راجع واربط', 'احجز', 'اقترح']);
  assert.match(v.actions[1].detail, /حسب الشريك$/);
  assert.equal(v.others.length, 2);
  const shown = JSON.stringify(v);
  assert.doesNotMatch(shown, /\d{4}-\d{2}-\d{2}/, 'no ISO dates in the view');
});
test('Trips view flags a mismatch between summary count and actions', () => {
  const trips = ex('me-trips'); trips.trips[0].actionCount = 7;
  assert.equal(vm.tripsView({trips, actions: ex('trip-actions'), today: '2026-12-04'}).warnings.length, 1);
});
test('urgency without a partner source is not shown as urgency', () => {
  const a = ex('trip-actions'); a.items[1].urgency = {reason: 'آخر فرصة', source: ''};
  assert.doesNotMatch(vm.actionsView(a)[1].detail ?? '', /آخر فرصة/);
});
test('empty state when there are no trips', () => {
  const v = vm.tripsView({trips: {trips: []}, actions: null, today: '2026-12-04'});
  assert.equal(v.empty, true); assert.equal(v.badge, null);
});

test('Now view: before (grouped checklist) and during (leave-at)', () => {
  const trip = ex('me-trips').trips[0];
  const b = vm.nowView({now: ex('now-before'), trip});
  assert.equal(b.mode, 'before'); assert.equal(b.countdownNumber, 15); assert.equal(b.countdownUnit, 'يومًا');
  assert.deepEqual(b.groups.map(g => g.items.length), [2, 3, 1]);
  assert.match(b.departure, /بعد ربط تأكيد الطيران/, 'no departure time without a linked confirmation');
  const d = vm.nowView({now: ex('now-active'), trip});
  assert.equal(d.leaveAt, '11:40'); assert.equal(d.next, 'غداء');
});

test('Account view maps enums to Arabic and counts pending confirmations', () => {
  const v = vm.accountView({preferences: ex('preferences'), inbox: ex('booking-inbox')});
  assert.equal(v.preferences.find(p => p.id === 'travelers').value, 'بالغان · طفلان');
  assert.equal(v.preferences.find(p => p.id === 'interests').value, 'تاريخ · طبيعة · أسواق');
  assert.equal(v.inbox.pending, 'تأكيدان بالانتظار');
  assert.match(v.inbox.senders, /عنوانان$/);
  assert.doesNotMatch(JSON.stringify(v.preferences), /relaxed|moderate|history/);
});
