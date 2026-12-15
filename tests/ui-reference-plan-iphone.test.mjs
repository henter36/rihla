// #21 / #485: the phone shows the model's draft, saves it with the proposed body, and reopens
// the saved trip from «رحلاتي» (online or from the device copy).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const require = createRequire(import.meta.url);
const rv = require('../mobile/ui/reference-plan-view.cjs');
const ex = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-plan.json', import.meta.url), 'utf8'));
const yaml = readFileSync(new URL('../contracts/openapi.yaml', import.meta.url), 'utf8');
const src = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('a draft carrying the model plan is recognised with its revision; a legacy draft is not', () => {
  const d = {trip: {id: 't', revision: 3}, referencePlan: ex.plan};
  assert.deepEqual(rv.fromDraft(d), {plan: ex.plan, revision: 3, canSave: true});
  assert.equal(rv.fromDraft({...d, canApprove: false}).canSave, false, 'the server says it cannot be saved now');
  assert.equal(rv.fromDraft({trip: {revision: 3}, model: {}}), null);
  assert.equal(rv.fromDraft({trip: {}, referencePlan: ex.plan}), null, 'no revision, no save');
  assert.equal(rv.fromDraft({trip: {revision: 1}, referencePlan: {...ex.plan, strategy: 'other'}}), null);
});

test('the save body is ReferencePlanSaveProposed exactly, as in the proposed example', () => {
  const body = rv.saveBody(1);
  assert.deepEqual(body, ex.save);
  const schema = JSON.parse(/^ {4}ReferencePlanSaveProposed: (.*)$/m.exec(yaml)[1]);
  assert.deepEqual(new Set(Object.keys(body)), new Set(schema.required));
  assert.equal(Object.hasOwn(body, 'reviewId'), false);
});

test('the saved trip id is read from the reply; nothing else is needed', () => {
  assert.equal(rv.savedTripId({trip: {id: 'a'}}), 'a');
  assert.equal(rv.savedTripId({status: 'saved', tripId: 'b'}), 'b');
  assert.equal(rv.savedTripId({}), null);
});

test('a changed draft is read again; nothing is overwritten silently', () => {
  assert.deepEqual(rv.saveError({status: 409}), {text: rv.SAVE.stale, reread: true});
  assert.equal(rv.saveError({body: {code: 'REFERENCE_APPROVAL_STALE'}}).reread, true);
  assert.equal(rv.saveError({status: 404}).text, rv.SAVE.expired);
  for (const error of [{status:500},new TypeError('network')]) {
    const result = rv.saveError(error);
    assert.match(result.text, /تعذر تأكيد الحفظ/);
    assert.doesNotMatch(result.text, /لم يُحفظ شيء/);
    assert.equal(result.reread,false);
  }
});

test('a saved trip model with the plan opens as the model program; a legacy model does not', () => {
  assert.deepEqual(rv.fromTripModel({revision: 2, referencePlan: ex.plan}), {plan: ex.plan});
  assert.equal(rv.fromTripModel({days: []}), null);
  assert.equal(rv.fromTripModel(null), null);
});

test('the new-trip flow sends a model draft to its own step and saves with the proposed body', () => {
  const flow = src('../mobile/ui/screens/NewTripFlow.js');
  assert.match(flow, /const stepFor=d=>rv\.fromDraft\(d\)\?'plan':'draft';/);
  assert.match(flow, /api\.approveReference\(attempt,rv\.saveBody\(reference\.revision,reference\.draftOnly\)\)/);
  // Saving needs the traveler's acknowledgement; no route review or place picking on this path.
  assert.match(flow, /disabled=\{busy\|\|!accepted\|\|!reference\.canSave\} onPress=\{saveReference\}/);
  assert.match(flow, /\{!reference\.canSave&&<Banner tone="warn" text=\{rv\.SAVE\.blocked\}\/>\}/);
  const plan = flow.slice(flow.indexOf("{step==='plan'&&planned&&"), flow.indexOf("{step==='route'&&note&&"));
  assert.doesNotMatch(plan, /startRoute|RouteStep|reviewId/);
  const shell = src('../mobile/ui/AppShell.js');
  assert.match(shell, /approveReference:\(id,body\)=>source\.post\(`\/itineraries\/\$\{enc\(id\)\}\/approve`,body\)/);
});

test('«رحلاتي» opens a saved model trip read-only, from the server or the device copy', () => {
  const shell = src('../mobile/ui/AppShell.js');
  assert.match(shell, /const refTrip=program&&rv\.fromTripModel\(program\.model\);/);
  assert.match(shell, /program&&refTrip&&<ScreenBoundary key=\{program\.tripId\} onBack=\{\(\)=>setProgram\(null\)\}><ReferenceTrip/);
  assert.match(shell, /program&&!refTrip&&!program\.visit&&!flowOpen&&<DayScreen/);
  // The automatic transition check reads legacy days only.
  assert.match(shell, /program\.visit\|\|rv\.fromTripModel\(program\.model\)\)return null;/);
  // The device copy is the model the server returned, kept as for every program.
  assert.match(shell, /persist\(\{models:\{\[tripId\]:model\}\}\)/);
});

test('the shared plan screen lays out the view without rewording it', () => {
  const screen = src('../mobile/ui/ReferencePlan.js');
  assert.doesNotMatch(screen, /verification|basis|sourceIds/);
  const view = rv.planView(ex.plan);
  assert.equal(view.days.length, 2);
  assert.deepEqual(view.days[0].items.map(i => i.type), ['leg', 'visit', 'leg', 'visit', 'leg']);
});

// #557: the merged contract envelopes, read as they are.
const env = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-journey-envelopes.json', import.meta.url), 'utf8'));
const vm = require('../mobile/ui/view-models.cjs');

test('the phone reads the contract envelopes as they are', () => {
  assert.deepEqual(rv.fromDraft(env.draft), {plan: env.draft.referencePlan, revision: env.draft.trip.revision, canSave: env.draft.canApprove});
  assert.deepEqual(rv.saveBody(env.draft.trip.revision), env.approve);
  assert.equal(rv.savedTripId(env.saved), env.model.id);
  assert.deepEqual(rv.fromTripModel(env.model), {plan: env.model.referencePlan});
});

test('a question or a partial plan is shown, never saved, and re-sends nothing', () => {
  const q = rv.blockedOutcome(env.needsInput);
  assert.deepEqual([q.kind, q.question], ['question', env.needsInput.outcome.question]);
  const p = rv.blockedOutcome(env.partial);
  assert.equal(p.kind, 'partial');
  assert.equal(p.missing.length, env.partial.outcome.missingDates.length);
  assert.equal(p.view.days.length, env.partial.outcome.plan.days.length);
  const r = rv.blockedOutcome({requestId: env.partial.requestId, status: 'blocked', outcome: {status: 'review_needed', plan: env.partial.outcome.plan, diagnostics: [{code: 'LEG_GAP', dayId: 'd1', subjectId: 'l1'}]}});
  assert.equal(r.kind, 'review');
  assert.doesNotMatch(JSON.stringify(r), /LEG_GAP/, 'diagnostic codes stay in the admin panel');
  assert.equal(rv.blockedOutcome({status: 'blocked'}), null, 'a legacy blocked status keeps its message');
  assert.equal(rv.blockedOutcome({status: 'draft_ready'}), null);
  const flow = src('../mobile/ui/screens/NewTripFlow.js');
  assert.ok(flow.includes("const ro=rv.blockedOutcome(status);\n  if(ro){setWait(null);setOutcome(ro);setStep('outcome');return}"));
  const out = flow.slice(flow.indexOf("{step==='outcome'&&outcome&&"), flow.indexOf("{step==='route'&&note&&"));
  assert.doesNotMatch(out, /approve|saveReference|generate\(/);
});

test('«رحلاتي» shows a model trip with its plan stage only; empty stages are not counted', () => {
  const view = vm.tripsView({trips: {trips: [env.summary]}, actions: {items: []}, today: env.summary.startDate});
  assert.deepEqual(view.focus.stages.map(st => st.id), ['plan']);
  assert.equal(view.focus.secondaryCta, null);
  assert.deepEqual(view.warnings, []);
});

test('«تأخرت» says it is not available for a model trip instead of failing on its days', () => {
  assert.match(src('../mobile/ui/AppShell.js'), /if\(rv\.fromTripModel\(model\)\)throw new Error\('«تأخرت» غير متاح بعد لرحلة أعدّ النموذج برنامجها\.'\);/);
});

test('the legacy draft view is not built from a model-plan envelope (it has no legacy model)', () => {
  assert.match(src('../mobile/ui/screens/NewTripFlow.js'), /const dv=draft&&!reference&&nt\.draftView\(draft\);/);
  assert.equal(Object.hasOwn(env.draft, 'model'), false);
});

test('Madrid v3 needs explicit draft permission and never saves as planning', () => {
  const sample = JSON.parse(src('../contracts/examples/proposed/reference-partial-schedule-v3.json'));
  const draft = rv.fromDraft(sample.draft);
  assert.equal(draft.canSave, true);
  assert.deepEqual(rv.saveBody(draft.revision, draft.draftOnly), sample.save);
  for (const patch of [{canSaveDraft:false},{canSaveDraft:undefined},{canApprove:true}]) {
    assert.equal(rv.fromDraft({...sample.draft,...patch}).canSave,false);
  }
  const view = rv.planView(draft.plan);
  assert.equal(view.days.length,2);
  assert.equal(view.days[0].items.find(item=>item.unverified)?.text,'انتقال غير متحقق');
  assert.doesNotMatch(view.days[1].label,/غير متحقق/);
});
