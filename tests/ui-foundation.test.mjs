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

test('the v22 bar in RTL order, «حسابي» under «المزيد» (owner, 14 Dec)', () => {
  assert.deepEqual(nav.DESTINATIONS.map(d => d.label), ['البداية', 'رحلاتي', 'المساعد', 'استكشف', 'الآن']);
  assert.deepEqual(nav.MORE.map(d => d.id), ['account']);
  assert.ok(!nav.DESTINATIONS.some(d => d.id === 'account'));
});
test('app opens on Now only during a trip, otherwise on البداية, and respects an override', () => {
  for (const p of ['none', 'planning', 'before', 'after']) assert.equal(nav.initialDestination(p), 'home');
  assert.equal(nav.initialDestination('during'), 'now');
  assert.equal(nav.initialDestination('during', 'account'), 'account');
  assert.equal(nav.initialDestination('before', 'bogus'), 'home');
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

// Rich fixtures pin exact wording; contract examples (whatever version) only check invariants.
const rich = {
  trips: {trips: [
    {id: 'trip-ist', destination: 'إسطنبول', phase: 'before', startDate: '2026-12-19', endDate: '2026-12-23', zone: 'Europe/Istanbul', travelers: 4, actionCount: 3, image: null, revision: 12,
      stages: {plan: {done: 1, total: 1}, book: {done: 4, total: 9}, link: {done: 5, total: 7}, manage: {done: 0, total: 5}}},
    {id: 'trip-geo', destination: 'جورجيا', phase: 'planning', startDate: null, endDate: null, travelers: 2, actionCount: 0, image: null, revision: null,
      stages: {plan: {done: 0, total: 1}, book: {done: null, total: null}, link: {done: null, total: null}, manage: {done: null, total: null}}},
    {id: 'trip-dxb', destination: 'دبي', phase: 'after', startDate: '2026-03-10', endDate: '2026-03-15', travelers: 4, actionCount: 0, image: null, revision: 3,
      stages: {plan: {done: 1, total: 1}, book: {done: 6, total: 6}, link: {done: 6, total: 6}, manage: {done: 6, total: 6}}},
  ]},
  actions: {tripId: 'trip-ist', revision: 12, items: [
    {id: 'act-1', kind: 'link_confirmation', title: 'وصل تأكيدان إلى بريد الحجوزات', detail: 'الفندق · التذاكر', priority: 1, urgency: null, target: {inboxItemId: 'inbox-1'}},
    {id: 'act-2', kind: 'book_activity', title: 'صهريج البازيليك · اليوم 2', detail: 'غير محجوز', priority: 2, urgency: {reason: 'يُنصح بالحجز مبكرًا', source: 'partner-a', checkedAt: '2026-12-04T10:00:00Z'}, target: {dayId: 'd2', activityId: 'a-cistern'}},
    {id: 'act-3', kind: 'fill_gap', title: 'اليوم 3 بلا مكان للغداء', detail: 'راجع الخيارات', priority: 3, urgency: null, target: {dayId: 'd3'}},
  ]},
};
const clone = x => JSON.parse(JSON.stringify(x));

test('Trips view (rich): badge equals actions, stages, CTAs', () => {
  const v = vm.tripsView({...clone(rich), today: '2026-12-04'});
  assert.equal(v.focus.title, 'إسطنبول');
  assert.equal(v.focus.countdown, 'بعد 15 يومًا');
  assert.equal(v.badge, '3');
  assert.deepEqual(v.warnings, []);
  assert.deepEqual(v.focus.stages.map(s => [s.id, s.state]), [['plan', 'done'], ['book', 'current'], ['link', 'todo'], ['manage', 'todo']]);
  assert.equal(v.focus.stages[1].caption, '4 من 9 محجوزة');
  assert.equal(v.focus.stages[2].caption, 'تأكيدان بالانتظار');
  assert.equal(v.focus.secondaryCta, 'أكمل الحجز (5)');
  assert.deepEqual(v.actions.map(a => a.cta), ['راجع واربط', 'احجز', 'اقترح']);
  assert.match(v.actions[1].detail, /حسب الشريك$/);
  assert.equal(v.others.length, 2);
  assert.doesNotMatch(JSON.stringify(v), /\d{4}-\d{2}-\d{2}/);
});
test('unmeasured stages (null) read as not computed, never as done', () => {
  const d = clone(rich); d.trips.trips[0].stages = {plan: {done: 1, total: 1}, book: {done: null, total: null}, link: {done: null, total: null}, manage: {done: null, total: null}};
  const v = vm.tripsView({...d, today: '2026-12-04'});
  assert.deepEqual(v.focus.stages.map(s => s.state), ['done', 'current', 'todo', 'todo']);
  assert.equal(v.focus.stages[1].caption, 'غير محسوب بعد');
  assert.equal(v.focus.stages[1].progress, 0);
  assert.equal(v.focus.secondaryCta, null);
});
test('null destination and travelers do not leak null into the UI', () => {
  const d = clone(rich); d.trips.trips[0].destination = null; d.trips.trips[0].travelers = null;
  const v = vm.tripsView({...d, today: '2026-12-04'});
  assert.equal(v.focus.title, 'رحلة بلا وجهة بعد');
  assert.doesNotMatch(v.focus.meta, /null|undefined/);
});
test('summary count vs actions mismatch is flagged', () => {
  const d = clone(rich); d.trips.trips[0].actionCount = 7;
  assert.equal(vm.tripsView({...d, today: '2026-12-04'}).warnings.length, 1);
});
test('urgency needs reason, partner source and checkedAt', () => {
  for (const u of [{reason: 'آخر فرصة', source: ''}, {reason: 'آخر فرصة', source: 'partner-a'}]) {
    const a = clone(rich.actions); a.items[1].urgency = u;
    assert.doesNotMatch(vm.actionsView(a)[1].detail ?? '', /آخر فرصة/);
  }
});
test('new action kinds from contract 0.2', () => {
  const a = {items: [{id: 'x', kind: 'resolve_conflict', title: 't', priority: 1, urgency: null, target: {}}, {id: 'y', kind: 'review_route', title: 't', priority: 2, urgency: null, target: {}}, {id: 'z', kind: 'unknown_kind', title: 't', priority: 3, urgency: null, target: {}}]};
  assert.deepEqual(vm.actionsView(a).map(x => [x.cta, x.tone]), [['حلّ التعارض', 'danger'], ['راجع الانتقالات', 'warn']]);
});
test('empty state when there are no trips', () => {
  const v = vm.tripsView({trips: {trips: []}, actions: null, today: '2026-12-04'});
  assert.equal(v.empty, true); assert.equal(v.badge, null);
});

test('Now view: before groups, during with and without a departure estimate', () => {
  const trip = rich.trips.trips[0];
  const b = vm.nowView({now: ex('now-before'), trip});
  assert.equal(b.mode, 'before'); assert.equal(b.countdownNumber, 15); assert.equal(b.countdownUnit, 'يومًا');
  assert.ok(b.groups.length > 0);
  assert.match(b.departure, /بعد ربط تأكيد الطيران/, 'no departure time without a linked confirmation');
  const during = {phase: 'during', generatedAt: '2026-12-20T07:15:00Z', during: {dayId: 'd2', current: {title: 'صهريج البازيليك'}, next: {title: 'غداء', startMinute: 720}, leaveAtMinute: 700, suggestion: null, offline: false}};
  assert.equal(vm.nowView({now: during, trip}).leaveAt, '11:40');
  during.during.leaveAtMinute = null;
  const d = vm.nowView({now: during, trip});
  assert.equal(d.leaveAt, null); assert.equal(d.leaveHint, 'وقت المغادرة غير محسوب بعد');
});

test('Account view: enums in Arabic, configured and not-configured inbox', () => {
  const prefs = {revision: 3, pace: 'relaxed', maxWalkKm: 5, travelers: {adults: 2, children: 2}, spendLevel: 'moderate', interests: ['history', 'nature', 'markets', 'local_experiences'], halalOnly: true, prayerAware: null, excludedPlaceIds: []};
  const ready = {status: 'ready', address: 'u@in.rihla.app', verifiedSenders: 2, items: [{id: 'i1', status: 'pending_link'}, {id: 'i2', status: 'pending_link'}]};
  const v = vm.accountView({preferences: prefs, inbox: ready});
  assert.equal(v.preferences.find(p => p.id === 'travelers').value, 'بالغان · طفلان');
  assert.equal(v.preferences.find(p => p.id === 'interests').value, 'تاريخ · طبيعة · أسواق · تجارب محلية');
  assert.equal(v.toggles.find(t => t.id === 'prayerAware').hint, 'غير محدد');
  assert.equal(v.inbox.configured, true); assert.equal(v.inbox.pending, 'تأكيدان بالانتظار'); assert.match(v.inbox.senders, /عنوانان$/);
  const off = vm.accountView({preferences: prefs, inbox: {status: 'not_configured', address: null, verifiedSenders: 0, items: []}});
  assert.equal(off.inbox.configured, false);
  assert.doesNotMatch(JSON.stringify(v.preferences), /relaxed|moderate|history/);
});

test('every contract example renders without leaking null, ISO dates or enums', () => {
  const trips = ex('me-trips');
  const tv = vm.tripsView({trips, actions: ex('trip-actions'), today: '2026-12-04'});
  assert.equal(tv.badge, tv.actions.length ? String(tv.actions.length) : null);
  const nv = vm.nowView({now: ex('now-before'), trip: trips.trips[0]});
  const av = vm.accountView({preferences: ex('preferences'), inbox: ex('booking-inbox')});
  const inbox = ex('booking-inbox');
  assert.equal(av.inbox.configured, !(inbox.status === 'not_configured' || !inbox.address));
  for (const v of [tv, nv, av]) {
    const shown = JSON.stringify(v, (k, x) => (k === 'id' || k === 'target' || k === 'kind' || k === 'tone' || k === 'mode' || k === 'state' || k === 'phase') ? undefined : x);
    assert.doesNotMatch(shown, /\d{4}-\d{2}-\d{2}|"null"|undefined|relaxed|moderate|not_configured|pending_link/);
  }
});

test('Now view: a trip 30 days away shows "قبل السفر" items and keeps group order (#61)', () => {
  const now = {phase: 'before', generatedAt: '2026-11-19T08:00:00Z', before: {daysUntil: 30, departure: null, checklist: [
    {group: 'before_trip', id: 'a', title: 'راجع تعارضات الجدول', done: false},
    {group: 'three_days_before', id: 'b', title: 'نزّل البرنامج', done: false},
    {group: 'mystery_group', id: 'c', title: 'غير معروف', done: false},
  ]}};
  const v = vm.nowView({now, trip: {destination: 'إسطنبول', startDate: '2026-12-19'}});
  assert.deepEqual(v.groups.map(g => g.label), ['قبل السفر', 'قبل السفر بـ 3 أيام']);
  assert.equal(v.groups[0].items[0].title, 'راجع تعارضات الجدول');
  assert.equal(v.countdownUnit, 'يومًا');
});

test('link stage: a measured count without a total is shown, never as progress or done', () => {
  const trip = s => ({id: 't', phase: 'before', startDate: null, stages: {plan: {done: 3, total: 3}, book: {done: null, total: null}, link: s, manage: {done: 0, total: 5}}});
  const link = s => vm.stagesView(trip(s), '2026-12-05')[2];
  assert.deepEqual([link({done: 2, total: null}).caption, link({done: 2, total: null}).progress, link({done: 2, total: null}).state], ['حجزان مربوطان', 0, 'todo']);
  assert.equal(link({done: 0, total: null}).caption, 'لا حجوزات مربوطة بعد');
  assert.equal(link({done: 1, total: null}).caption, 'حجز واحد مربوط');
  assert.equal(link({done: 5, total: null}).caption, '5 حجوزات مربوطة');
  assert.equal(link({done: 12, total: null}).caption, '12 حجزًا مربوطًا');
  assert.equal(link({done: null, total: null}).caption, 'غير محسوب بعد');
  assert.equal(link({done: 1, total: 3}).caption, 'تأكيدان بالانتظار');
});
