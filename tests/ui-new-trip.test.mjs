import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {assertSchema} from './contract-response-check.mjs';
const require = createRequire(import.meta.url);
const nt = require('../mobile/ui/new-trip-model.cjs');
const pe = require('../mobile/ui/preview-edits.cjs');
const em = require('../mobile/ui/edit-model.cjs');
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-06T08:00:00Z');
const ID = '3f2b8c1e-5d4a-4b6c-9e7f-0a1b2c3d4e5f';
const filled = () => ({...nt.initialForm(NOW), destination: 'إسطنبول', basePlace: 'فندق السلطان', interests: ['history', 'food'], consent: true});

test('basics: the zone follows the destination; unknown cities ask for the country', () => {
  assert.equal(nt.zoneFor('إسطنبول، تركيا'), 'Europe/Istanbul');
  assert.equal(nt.zoneFor('Girona'), 'Europe/Madrid');
  assert.equal(nt.zoneFor('مدينة غير معروفة'), null);
  assert.equal(nt.zoneOf({destination: 'مدينة غير معروفة', zone: 'Asia/Tbilisi'}), 'Asia/Tbilisi');
  assert.equal(nt.endDate({startDate: '2026-12-20', days: 3}), '2026-12-22');
});

test('basics: the request matches GenerationInput; pace maps to a daily cap; base place is planning-only', () => {
  const body = nt.buildRequest(filled(), ID, NOW);
  assertSchema('GenerationInput', body);
  assert.equal(body.planning.zone, 'Europe/Istanbul');
  assert.equal(body.planning.basePlace, 'فندق السلطان');
  assert.equal(body.endDate, nt.endDate(filled()));
  assert.deepEqual(body.activityPreferences, {interests: ['history', 'food'], maxDailyActivities: 3});
  assert.equal(body.consent, true);
});

test('basics: zone, base place and future dates are checked before any request; no tick (#607)', () => {
  assert.equal(nt.check({...filled(), consent: undefined}, NOW), null);
  assert.match(nt.check({...filled(), destination: 'مدينة غير معروفة'}, NOW), /البلد/);
  assert.match(nt.check({...filled(), basePlace: ''}, NOW), /المبيت/);
  assert.match(nt.check({...filled(), startDate: '2026-12-01'}, NOW), /مستقبلية/);
  assert.equal(nt.check(filled(), NOW), null);
});

test('preview draft is a valid ItineraryDraft over the requested dates, and its route template is valid', () => {
  const sample = JSON.parse(read('contracts/examples/current/trip-model.json'));
  const body = nt.buildRequest({...filled(), days: 5}, ID, NOW);
  const draft = pe.generatedDraft(body, sample, new Date(NOW));
  assertSchema('ItineraryDraft', draft);
  assert.equal(draft.model.days.length, 5);
  assert.deepEqual([draft.model.days[0].date, draft.model.days[4].date], [body.startDate, body.endDate]);
  assert.equal(new Set(draft.model.days.flatMap(d => d.items.map(i => i.id))).size, draft.model.days.flatMap(d => d.items).length);
  assert.ok(draft.model.days.every(d => d.startPlace === 'فندق السلطان'));
  const tpl = pe.template(draft.model, 'trip-ist', {}, null);
  assertSchema('RouteReviewTemplate', tpl);
  const v = em.routeView(tpl, em.routeSelection(tpl), {}, draft.model);
  assert.equal(v.days.length, 5);
  assert.match(v.hint, /اطلب الاقتراحات دفعة واحدة/);
  assert.ok(draft.model.days.every(d => d.items.every(i => i.kind === 'transition' || i.place !== 'الفندق')));
});

test('draft view: summary, honest note, per-day visits; expired drafts cannot be reviewed', () => {
  const sample = JSON.parse(read('contracts/examples/current/trip-model.json'));
  const draft = pe.generatedDraft(nt.buildRequest(filled(), ID, NOW), sample, new Date(NOW));
  const v = nt.draftView(draft, NOW);
  assert.equal(v.summary, '7 أنشطة في 3 أيام');
  assert.match(v.note, /غير معتمدة/);
  assert.equal(v.days.length, 3);
  assert.ok(v.days[1].items.length > 0 && /^\d\d:\d\d$/.test(v.days[1].items[0].time));
  assert.equal(v.canReview, true);
  assert.equal(nt.draftView(draft, Date.parse(draft.expiresAt) + 1).canReview, false);
  assert.match(nt.draftView({...draft, routeReviewAvailable: false}, NOW).blockedNote, /لا يمكن اعتماد/);
});

test('UI wiring: trips screen starts the flow; shell uses /itineraries/* and opens the saved trip', () => {
  const shell = read('mobile/ui/AppShell.js');
  assert.ok(shell.includes("const start=offline||source.recoveredOriginal||source.calibrationReadOnly||source.calibrationRepair?null:()=>setNewTrip(source.operatorPilot&&pending.record?{resume:pending.record}:{});") && shell.includes("onStart={start}"));
  assert.ok(shell.includes('onOriginal={onOriginal}') && shell.includes('const onOriginal=source.recoveredOriginal?'));
  assert.ok(read('mobile/ui/screens/TripsScreen.js').includes('title="عرض المسودة الأصلية" onPress={onOriginal}'));
  for (const p of ["'/itineraries/request-id'", "'/itineraries/generate'", '/route-review`', '/approve`,{reviewId,acceptTentativeActivities:true}']) assert.ok(shell.includes(p), p);
  assert.ok(shell.includes('load().then(()=>openProgram(tripId,title))'));
  const vm = require('../mobile/ui/view-models.cjs');
  assert.ok(read('mobile/ui/view-models.cjs').includes("{id:'plan',title:'خطّط رحلة جديدة'"));
  assert.ok(vm);
  assert.ok(read('mobile/ui/screens/NewTripFlow.js').includes('disabled={busy||!accepted}'));
});

test('draft edits: request bodies use the server key sets; replace/complete/remove previews are valid ItineraryEditResults', () => {
  assert.deepEqual(nt.editRequest({kind: 'replace', activityId: 'a1'}, 4), {kind: 'replacement-options', baseRevision: 4, activityId: 'a1'});
  assert.deepEqual(nt.editRequest({kind: 'replace', activityId: 'a1'}, 4, 'c9'), {kind: 'replace', baseRevision: 4, activityId: 'a1', candidateId: 'c9'});
  assert.deepEqual(nt.editRequest({kind: 'complete', dayId: 'd2'}, 4), {kind: 'completion-options', baseRevision: 4, dayId: 'd2'});
  assert.deepEqual(nt.editRequest({kind: 'complete', dayId: 'd2'}, 4, 'c9'), {kind: 'complete-day', baseRevision: 4, dayId: 'd2', candidateId: 'c9'});
  assert.deepEqual(nt.editRequest({kind: 'remove', activityId: 'a1'}, 4), {kind: 'remove', baseRevision: 4, activityId: 'a1'});

  const sample = JSON.parse(read('contracts/examples/current/trip-model.json'));
  const draft = pe.generatedDraft(nt.buildRequest(filled(), ID, NOW), sample, new Date(NOW));
  const item = nt.draftView(draft, NOW).days[1].items.find(i => i.editable);
  const opts = pe.draftEdit(draft, nt.editRequest({kind: 'replace', activityId: item.activityId}, 1)).result;
  assertSchema('ItineraryEditResult', opts);
  const ov = nt.optionsView(opts);
  assert.match(ov.title, /^بدائل «/);
  assert.equal(ov.options.length, 3);
  const rep = pe.draftEdit(draft, nt.editRequest({kind: 'replace', activityId: item.activityId}, 1, opts.options[0].candidateId));
  assertSchema('ItineraryEditResult', {...rep.result, editId: ID});// the mock route adds editId
  assert.match(nt.editPreviewView(rep.result, draft.model).text, new RegExp(`^«${opts.options[0].name}» بدل «${item.title}» في \\d\\d:\\d\\d\\.$`));
  const comp = pe.draftEdit(draft, nt.editRequest({kind: 'complete', dayId: draft.model.days[0].id}, 1)).result;
  assertSchema('ItineraryEditResult', comp);
  assert.equal(nt.optionsView(comp).title, 'أنشطة مقترحة لهذا اليوم');
  const rem = pe.draftEdit(draft, nt.editRequest({kind: 'remove', activityId: item.activityId}, 1));
  assertSchema('ItineraryEditResult', {...rem.result, editId: ID});
  assert.equal(nt.editPreviewView(rem.result, draft.model).text, `يُحذف «${item.title}» من المسودة.`);
  const accepted = pe.wrapDraft({...rem.next, revision: 2}, {requestId: ID, destination: 'إسطنبول'}, new Date(NOW));
  assertSchema('ItineraryDraft', accepted);
  assert.equal(accepted.coverage.scheduledActivities, draft.coverage.scheduledActivities - 1);
  assert.throws(() => pe.draftEdit(draft, {kind: 'remove', baseRevision: 9, activityId: item.activityId}), /تغيّرت/);
});

test('UI wiring: draft edit endpoints, one edit at a time, accepted edits drop any earlier route review', () => {
  const shell = read('mobile/ui/AppShell.js'), flow = read('mobile/ui/screens/NewTripFlow.js');
  assert.ok(shell.includes('/edit-preview`,body)') && shell.includes('/edit-accept`,body)'));
  assert.ok(flow.includes('setDraft(d);setEdit(null);setRoute(null);setReview(null)'));
  assert.ok(flow.includes('{editId:edit.editId,baseRevision:rev()}'));
});

test('walking repair offered with a blocked review: shown in Arabic; accept keeps confirmed places at the next revision', () => {
  const gf = require('../mobile/generation-form.cjs');
  const timing = {status: 'route_repair_preview', changes: [{activityId: 'a1', title: 'آيا صوفيا', from: 540, to: 570, dayId: 'd2'}], previousAllocatedMinutes: 10, requiredMinutes: 25, routeRequests: 0, canApprove: false, saved: false, routeReviewRequired: true};
  const v = em.reviewView({status: 'route_review_blocked', issues: [{code: 'ROUTE_ARRIVAL_CONFLICT'}], repair: timing}, null, null);
  assert.equal(v.repair.title, 'تعديل التوقيت المقترح');
  assert.match(v.repair.need, /المخصص لهذا الانتقال 10 دقيقة، والمشي يحتاج 25 دقيقة/);
  assert.deepEqual(v.repair.changes, ['آيا صوفيا: 09:00 ← 09:30']);
  assert.equal(v.repair.cta, 'أقبل تعديل التوقيت');
  const reorder = em.repairView({...timing, kind: 'station_reorder', unreviewedLegs: 2, beforeOrder: [{activityId: 'a', title: 'أ', start: 540}], afterOrder: [{activityId: 'b', title: 'ب', start: 540}]});
  assert.deepEqual([reorder.title, reorder.before, reorder.after], ['ترتيب بديل للمحطات', ['1. 09:00 · أ'], ['1. 09:00 · ب']]);
  assert.match(reorder.warning, /^2 انتقالات جديدة تحتاج مراجعة/);
  assert.equal(em.reviewView({status: 'route_review_blocked', issues: []}, null, null).repair, null);

  const sample = JSON.parse(read('contracts/examples/current/trip-model.json'));
  const draft = pe.generatedDraft(nt.buildRequest(filled(), ID, NOW), sample, new Date(NOW));
  const raw = {...timing, editId: ID, proposal: {baseRevision: draft.trip.revision, next: draft.trip}};
  assert.deepEqual(gf.repairAcceptance(draft, raw), {editId: ID, baseRevision: draft.trip.revision});
  const tpl = pe.template(draft.model, 'trip-ist', {}, null);
  const prior = em.changedStop(em.routeSelection(tpl), 0, 0, 'hotel-id', true);
  const chosen = {'0:0': {label: tpl.days[0].stops[0].label, placeId: 'hotel-id', name: 'فندق السلطان'}};
  const next = gf.repairSelection({...tpl, baseRevision: tpl.baseRevision + 1}, prior);
  assert.deepEqual([next.days[0].stops[0].placeId, next.days[0].stops[0].confirmed], ['hotel-id', true]);
  assert.deepEqual(em.carryChosen(next, chosen), {'0:0': chosen['0:0']});
  const flow = read('mobile/ui/screens/NewTripFlow.js');
  assert.ok(flow.includes('gf.repairAcceptance(draft,review.raw)') && flow.includes('gf.repairSelection(t,route.selection)'));
});

test('alternatives carry the whole-day route check (#279): fits first, conflicts disabled, unchecked explained', () => {
  const opt = (id, routeCheck) => ({kind: 'insert', fromDayId: null, fromDate: null, candidateId: id, name: id, place: id, start: 600, duration: 60, earliest: 600, latest: 600, shiftMinutes: 0, preferenceScore: 0.5, neighborStraightLineMeters: null, sourceUrls: [], ...(routeCheck ? {routeCheck} : {})});
  const result = {status: 'replacement_options', baseRevision: 3, dayId: 'd1', replaced: {activityId: 'a', title: 'متحف', start: 600, duration: 60}, canApprove: false, saved: false, routeRequests: 7, searchLimited: true, note: 'مسودة',
    options: [
      opt('conflict', {status: 'day_route_conflict', reason: 'DAY_ROUTE_ARRIVAL_CONFLICT', routeDeltaMinutes: 25, dayTravelDeltaMinutes: null}),
      opt('unchecked', {status: 'conditional', reason: 'MODE_REQUIRES_TIMETABLE_REVIEW', routeDeltaMinutes: null, dayTravelDeltaMinutes: null}),
      opt('fits', {status: 'day_route_estimate_fits', reason: null, routeDeltaMinutes: 6, dayTravelDeltaMinutes: 3}),
      opt('saves', {status: 'day_route_estimate_fits', reason: null, routeDeltaMinutes: -4, dayTravelDeltaMinutes: -11}),
      opt('legacy'),
    ]};
  assertSchema('ItineraryEditResult', result);
  const {searchLimited, ...legacy} = result;
  assertSchema('ItineraryEditResult', {...legacy, routeRequests: 0, options: [opt('legacy')]});
  const v = nt.optionsView(result);
  assert.deepEqual(v.options.map(o => o.id), ['fits', 'saves', 'unchecked', 'legacy', 'conflict']);
  assert.deepEqual(v.options.map(o => o.route?.text ?? null), [
    'يزيد التنقل في اليوم 3 دقائق.', 'يوفّر 11 دقيقة من التنقل في اليوم.', 'النقل العام يحتاج مراجعة الجداول؛ لم نقدّر المسار.', null,
    'لا يكتمل اليوم بهذا البديل: الانتقالات لا تتسع قبل المواعيد التالية أو العودة للسكن.']);
  assert.deepEqual(v.options.map(o => !!o.route?.blocked), [false, false, false, false, true]);
  assert.equal(v.limited, 'قدّرنا مسارات بعض البدائل فقط ضمن حد الطلبات.');
  assert.match(read('mobile/ui/screens/NewTripFlow.js'), /disabled=\{busy\|\|!!o\.route\?\.blocked\}/);
});

test('#316 route reasons read in Arabic, not the generic fallback', () => {
  const ntm = require('../mobile/ui/new-trip-model.cjs');
  const base = {status: 'replacement_options', baseRevision: 1, dayId: 'd1', replaced: null, canApprove: false, saved: false, routeRequests: 0, note: ''};
  const opt = (id, reason) => ({candidateId: id, name: id, place: id, start: 600, duration: 60, sourceUrls: [], routeCheck: {status: 'conditional', reason, routeDeltaMinutes: null, dayTravelDeltaMinutes: null}});
  const v = ntm.optionsView({...base, options: [opt('a', 'PUBLISHED_POINT_REVIEW_REQUIRED'), opt('b', 'ROUTE_PROVIDER_NOT_CONFIGURED'), opt('c', 'TRANSIT_ALTERNATIVE_REVIEW_REQUIRED'), opt('d', 'WALK_ALTERNATIVE_REVIEW_REQUIRED')]});
  assert.deepEqual(v.options.map(o => o.route.text), ['موقع البديل يحتاج تأكيدًا قبل تقدير المسار.', 'تقدير المسارات غير مفعّل الآن.',
    'لا يتسع مشيًا، وقد يتسع بالنقل العام؛ اختر الوسيلة وراجعها قبل الاعتماد.', 'لا يتسع بالنقل العام، وقد يتسع مشيًا؛ اختر الوسيلة وراجعها قبل الاعتماد.']);
  assert.ok(v.options.every(o => !o.route.blocked), '#321: a mode alternative is conditional, not blocked');
});

test('#312 iPhone: a draft edit failure explains the edit, by the server code first (#447 review)', () => {
  const NOW_MS = Date.parse('2026-12-09T08:00:00Z');
  const open = {status: 'itinerary_draft', routeReviewAvailable: true, expiresAt: '2026-12-09T08:20:00Z'};
  const expired = {...open, expiresAt: '2026-12-09T07:59:00Z'};
  const gone = nt.editError({status: 404, code: 'GENERATION_DRAFT_UNAVAILABLE'}, open, NOW_MS);
  assert.match(gone, /انتهت مدة المسودة/);
  assert.doesNotMatch(gone, /احفظ|بقيت كما هي/, 'an unavailable draft cannot be saved');
  const stale = nt.editError({status: 409, code: 'GENERATION_EDIT_STALE'}, open, NOW_MS);
  assert.match(stale, /تغيّرت المسودة أو اعتُمدت/);
  assert.doesNotMatch(stale, /احفظ/);
  for (const status of [404, 405]) {
    assert.match(nt.editError({status}, open, NOW_MS), /غير متاح على هذا الخادم.*احفظها/, 'no code: an older server; save is offered while the draft is open');
    for (const draft of [expired, {...open, routeReviewAvailable: false}, {...open, status: 'itinerary_saved'}, null]) {
      const text = nt.editError({status}, draft, NOW_MS);
      assert.match(text, /غير متاح على هذا الخادم/);
      assert.doesNotMatch(text, /احفظ|بقيت كما هي/, 'no save advice for a draft that cannot be approved');
    }
  }
  assert.match(nt.editError({status: 409, code: 'EDIT_PROTECTED_ACTIVITY'}, open, NOW_MS), /مثبّت/, 'server edit codes keep their wording');
  assert.match(nt.editError({offline: true}, open, NOW_MS), /لا اتصال/);
  for (const e of [{status: 404}, {status: 404, code: 'GENERATION_DRAFT_UNAVAILABLE'}, {status: 409, code: 'GENERATION_EDIT_STALE'}]) assert.doesNotMatch(nt.editError(e, open, NOW_MS), /توليد/);
  assert.match(nt.generationError({status: 404}), /توليد البرامج غير متاح/, 'generation itself is unchanged');
  const flow = readFileSync(new URL('../mobile/ui/screens/NewTripFlow.js', import.meta.url), 'utf8');
  assert.match(flow, /const editCall=\(promise,then,onFail\)=>call\(promise,then,onFail,e=>nt\.editError\(e,draft\)\);/);
  for (const name of ['startEdit', 'pickOption', 'acceptEdit']) {
    const body = new RegExp(`const ${name}=(?:[^\\n]*\\n){1,3}`).exec(flow)[0];
    assert.match(body, /editCall\(api\.edit(Preview|Accept)/, `${name} uses the edit message`);
  }
});

test('#113: up to 14 days, and counts agree with the number in the draft summary', () => {
  assert.equal(nt.MAX_DAYS, 14);
  assert.equal(nt.check({...filled(), days: 14}, NOW), null, 'a 14-day request passes the shared generation rules');
  assert.match(nt.check({...filled(), days: 15}, NOW), /من 1 إلى 14/);
  const counts = [[14, 14, 14, '14 نشاطًا في 14 يومًا'], [14, 12, 14, '14 نشاطًا في 12 من 14 يومًا'], [2, 2, 2, 'نشاطان في يومين'], [9, 3, 3, '9 أنشطة في 3 أيام'], [1, 1, 1, 'نشاط واحد في يوم واحد']];
  for (const [scheduledActivities, daysWithActivities, totalDays, text] of counts) {
    assert.equal(nt.draftSummary({scheduledActivities, daysWithActivities, totalDays}), text);
  }
});

test('#113: the route step counts stations with the right form', () => {
  const stop = i => ({id: 's' + i, label: 'محطة ' + i, placeId: '', confirmed: false});
  const t = n => ({tripId: 't', baseRevision: 1, fingerprint: 'f', canApprove: false, days: [{dayId: 'd1', date: '2027-01-02', zone: 'Europe/Madrid', legs: [], stops: Array.from({length: n}, (_, i) => stop(i))}]});
  const hint = (n, open) => {
    const tt = t(n);
    let sel = em.routeSelection(tt);
    for (let i = open; i < n; i++) sel = em.changedStop(sel, 0, i, 'p' + i, true);
    return em.routeView(tt, sel, {}).hint;
  };
  assert.match(hint(30, 28), /حدد مكان 28 محطة فقط/);
  assert.match(hint(5, 2), /حدد مكان محطتين فقط/);
  assert.match(hint(5, 3), /حدد مكان 3 محطات فقط/);
});

// #485: the draft names where each activity comes from before the traveler saves anything,
// from the contract's own model.sources — the same text the activity card uses.
test('draft view: each activity names its source sites and check state, or says it has none', () => {
  const sample = JSON.parse(read('contracts/examples/current/trip-model.json'));
  const draft = pe.generatedDraft(nt.buildRequest(filled(), ID, NOW), sample, new Date(NOW));
  const items = draft.model.days.flatMap(d => d.items).filter(it => it.kind === 'activity');
  const [a, b, c] = items;
  const patch = new Map([[a.id, {sourceIds: ['s1', 's2']}], [b.id, {sourceIds: ['s3', 's4']}], [c.id, {sourceIds: [], provenance: 'user_added'}]]);
  const src = (id, activityId, url, status) => ({id, activityId, url, field: 'openingHours', status, authority: 'organizer', retrievedAt: '2026-12-01T10:00:00Z'});
  const model = {...draft.model,
    days: draft.model.days.map(d => ({...d, items: d.items.map(it => ({...it, ...patch.get(it.id)}))})),
    sources: [src('s1', 'x', 'https://www.agenda.example.org/a', 'verified'), src('s2', 'x', 'https://agenda.example.org/b', 'verified'),
      src('s3', 'y', 'https://museum.example.org/', 'verified'), src('s4', 'y', 'https://blog.example.net/', 'candidate')]};
  const v = nt.draftView({...draft, model}, NOW);
  const byId = new Map(v.days.flatMap(d => d.items).map(i => [i.id, i.source]));
  assert.equal(byId.get(a.id), 'المصدر: agenda.example.org · متحقق', 'one site listed once, www dropped');
  assert.equal(byId.get(b.id), 'المصدر: museum.example.org، blog.example.net · حالات تحقق مختلفة', 'mixed states are not shown as the best one');
  assert.equal(byId.get(c.id), 'أضفته بنفسك؛ لا يوجد مصدر مرتبط.');
  for (const it of items.slice(3)) assert.equal(byId.get(it.id), 'لا يوجد مصدر مرتبط بهذا العنصر.', 'no source is said, never left blank');
  assert.match(read('mobile/ui/screens/NewTripFlow.js'), /<Txt style=\{s\.caption\}>\{i\.source\}<\/Txt>/);
});

// #485: leaving «رحلة جديدة» mid-draft (a tab, a trip, an action) used to come back to an empty
// form with the draft out of reach. A request made in this flow is now reopened from the server.
test('leaving the new-trip flow: this attempt is reopened on return; an older attempt or no request is not', () => {
  const opened = 1_000, record = {v: 1, requestId: ID, destination: 'مدريد', savedAt: 1_500};
  assert.deepEqual(nt.reopenOnReturn({}, record, opened), {resume: record}, 'request made in this flow');
  assert.deepEqual(nt.reopenOnReturn({initial: {destination: 'x'}}, record, opened), {resume: record}, 'started from a booking, then requested');
  const older = {...record, savedAt: 500};
  assert.deepEqual(nt.reopenOnReturn({}, older, opened), {}, 'a record from an earlier attempt is not reopened over a new form');
  assert.deepEqual(nt.reopenOnReturn({}, null, opened), {}, 'no request yet: the form stays');
  const resuming = {resume: older};
  assert.equal(nt.reopenOnReturn(resuming, record, opened), resuming, 'already reopening: unchanged');
  assert.equal(nt.reopenOnReturn(false, record, opened), false, 'flow not open: nothing to do');
  const shell = read('mobile/ui/AppShell.js');
  assert.match(shell, /useEffect\(\(\)=>\{if\(newTrip&&!newTrip\.resume\)newTripOpenedAt\.current=Date\.now\(\)\},\[newTrip\]\);/);
  assert.match(shell, /if\(dest==='trips'&&!program\)return;\n {2}setNewTrip\(t=>nt\.reopenOnReturn\(t,pendingRecord,newTripOpenedAt\.current\)\);\n \},\[dest,program\]\);/);
});

// #485: generated drafts carry source_observation_unconfirmed (server trip-model projection);
// it must read as what it is, not «غير مصنّف».
test('draft source line: a value read from the source and not yet confirmed is named as such', () => {
  const sample = JSON.parse(read('contracts/examples/current/trip-model.json'));
  const draft = pe.generatedDraft(nt.buildRequest(filled(), ID, NOW), sample, new Date(NOW));
  const first = draft.model.days.flatMap(d => d.items).find(it => it.kind === 'activity');
  const model = {...draft.model,
    days: draft.model.days.map(d => ({...d, items: d.items.map(it => it.id === first.id ? {...it, sourceIds: ['o1']} : it)})),
    sources: [{id: 'o1', activityId: 'z', url: 'https://agenda.example.org/fixture', field: 'openingHours', status: 'source_observation_unconfirmed', authority: 'organizer', retrievedAt: null}]};
  const line = nt.draftView({...draft, model}, NOW).days.flatMap(d => d.items).find(i => i.id === first.id).source;
  assert.equal(line, 'المصدر: agenda.example.org · مقروء من المصدر، غير مؤكد');
});

// #483 (MAD22-03): a live run produced a stored draft with no visit at all. The screen said
// «لا أنشطة مقترحة لهذا اليوم» under every day and still offered review and saving.
test('a draft with no visit on any day: one message, no review or saving, completion still offered', () => {
  const sample = JSON.parse(read('contracts/examples/current/trip-model.json'));
  const draft = pe.generatedDraft(nt.buildRequest(filled(), ID, NOW), sample, new Date(NOW));
  const bare = {...draft, routeReviewAvailable: true,
    model: {...draft.model, days: draft.model.days.map(d => ({...d, items: d.items.filter(it => it.kind !== 'activity' && it.kind !== 'booking')}))}};
  const v = nt.draftView(bare, NOW);
  assert.match(v.nothing, /^لم نجد أنشطة نستطيع التحقق منها لهذه الرحلة، فلا يُحفظ برنامج فارغ\./);
  assert.equal(v.canReview, false, 'no route review, so no saving, for an empty program');
  assert.equal(v.blockedNote, null, 'one message, not a second one about missing days');
  assert.ok(v.days.length > 0 && v.days.every(d => !d.empty && d.items.length === 0), 'the per-day line is not repeated');
  const one = nt.draftView(draft, NOW);
  assert.equal(one.nothing, null, 'a draft with visits is unchanged');
  const screen = read('mobile/ui/screens/NewTripFlow.js');
  assert.match(screen, /\{view\.nothing&&<Banner tone="warn" text=\{view\.nothing\}\/>\}/);
  assert.match(screen, /\{onEdit&&<Button variant="outline" title="أضف نشاطًا مقترحًا لهذا اليوم"/, 'filling a day from reviewed candidates stays available');
});
