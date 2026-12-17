// Native-render check for «رحلة جديدة» on the --reference-model device fixture (#21).
// The web build tolerates what the native renderer rejects, and a release iPhone build closes on any
// uncaught render error (SIGABRT in ObjCTurboModule). This renders the real screen with React Native
// host rules, against the real fixture over HTTP, through the app's own API source, and checks:
//   create → the model's plan, 3 visits (09:00–20:00 and 09:00–19:00); resume of the same request → the same plan, no new request;
//   resume of an unknown request → a message, no new request; refused input → words, not a code;
//   a render error inside ScreenBoundary → a message, not a crash; no bare text outside <Text>.
// Synthetic data only; no provider, no paid call. Not a substitute for the iPhone (#21).
// Setup (once, outside the repo; no project dependency is added):
//   npm i --prefix /tmp/rtr react@19.3.0 react-test-renderer@19.3.0 @babel/core@7 @babel/register@7 \
//     @babel/preset-react@7 @babel/plugin-transform-modules-commonjs@7
// Run:   NODE_PATH=/tmp/rtr/node_modules node scripts/native-render-check.cjs
// Older app code (e.g. the source of an installed build): APP_REPO=/path/to/checkout (the fixture
// always comes from this repo).
const Module = require('module');
const path = require('path');
const fs = require('fs');
const assert = require('node:assert/strict');
const REPO = path.resolve(__dirname, '..');
const APP = path.resolve(process.env.APP_REPO ?? REPO);

require('@babel/register')({
  presets: [require.resolve('@babel/preset-react')],
  plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')],
  only: [p => p.startsWith(path.join(APP, 'mobile')) && !p.includes('node_modules')],
  extensions: ['.js', '.cjs'],
  cache: false,
});
const React = require('react');
const TR = require('react-test-renderer');
const {act} = TR;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// React Native host components as plain host types.
const host = name => {
  const C = React.forwardRef((props, ref) => React.createElement(name, {...props, ref}, props.children));
  C.displayName = name;
  return C;
};
const RN = {
  View: host('View'), Text: host('Text'), Pressable: host('Pressable'), ScrollView: host('ScrollView'),
  TextInput: host('TextInput'), ActivityIndicator: host('ActivityIndicator'), Switch: host('Switch'),
  SafeAreaView: host('SafeAreaView'), Image: host('Image'), Modal: host('Modal'),
  StyleSheet: {create: s => s, flatten: s => s, hairlineWidth: 1},
  Platform: {OS: 'ios', select: o => o.ios ?? o.default},
  Linking: {openURL: () => Promise.resolve()},
  I18nManager: {isRTL: true}, Dimensions: {get: () => ({width: 390, height: 844})},
  Keyboard: {dismiss() {}}, AccessibilityInfo: {announceForAccessibility() {}},
};
const svg = host('Svg');
const mocks = {'react-native': RN, 'react-native-svg': Object.assign(svg, {default: svg, Circle: host('Circle'), Path: host('Path'), Rect: host('Rect')})};
const REACT = require.resolve('react');
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  if (request === 'react') return REACT;
  if (mocks[request]) return `mock:${request}`;
  return resolve.call(this, request, parent, ...rest);
};
for (const [k, v] of Object.entries(mocks)) {
  const m = new Module(`mock:${k}`);
  m.exports = v; m.loaded = true;
  Module._cache[`mock:${k}`] = m;
}

// What the native renderer refuses: a string or number directly inside a host other than Text.
function bareText(node, trail = []) {
  if (node == null || typeof node !== 'object') return [];
  const here = [...trail, node.type], out = [];
  for (const child of node.children ?? []) {
    if ((typeof child === 'string' || typeof child === 'number') && node.type !== 'Text') out.push(`${here.slice(-3).join('>')}: ${JSON.stringify(child)}`);
    else out.push(...bareText(child, here));
  }
  return out;
}
function texts(node) {
  if (node == null) return [];
  if (typeof node === 'string') return [node];
  return (node.children ?? []).flatMap(child => texts(child));
}
const shown = r => texts(r.toJSON()).join(' | ').replace(/[⁦-⁩]/g, '');
const press = (r, label) => {
  const b = r.root.findAll(n => typeof n.props?.onPress === 'function' && texts(n).join('').includes(label))[0];
  assert.ok(b, 'button ' + label);
  b.props.onPress();
};
const pressLabel = (r, label) => {
  const b = r.root.findAll(n => typeof n.props?.onPress === 'function' && n.props.accessibilityLabel === label)[0];
  assert.ok(b, 'control ' + label);
  b.props.onPress();
};
const settle = async () => { for (let i = 0; i < 40; i++) await act(async () => { await new Promise(r => setTimeout(r, 15)); }); };

const PLAN = /هذا برنامج مقترح بالترتيب/;
const DESTINATION = 'مدريد التجريبية';

// The real fixture over HTTP, the app's own API source, the same calls as newTripApi in AppShell.js.
async function setup() {
  const {createFixtureServer} = await import(path.join(REPO, 'server/device-fixture.mjs'));
  const fx = createFixtureServer({host: '127.0.0.1', generationStrategy: 'reference_model'});
  await new Promise(r => fx.server.listen(0, '127.0.0.1', r));
  const {createApiSource} = require(path.join(APP, 'mobile/ui/api-source.cjs'));
  const source = createApiSource({base: `http://127.0.0.1:${fx.server.address().port}`, token: fx.token});
  const sent = [];
  const enc = encodeURIComponent;
  const track = (label, fn) => (...a) => { sent.push(label); return fn(...a); };
  const api = {
    requestId: () => source.get('/itineraries/request-id'),
    generate: track('POST generate', b => source.post('/itineraries/generate', b)),
    acceptJob: track('POST jobs', b => source.post('/itineraries/jobs', b)),
    jobStatus: id => source.get(`/itineraries/jobs/${enc(id)}`),
    read: id => source.get(`/itineraries/${enc(id)}`),
    approve: track('POST approve (legacy)', () => Promise.reject(new Error('legacy approve'))),
    approveReference: track('POST approve', (id, b) => source.post(`/itineraries/${enc(id)}/approve`, b)),
  };
  const NewTripFlow = require(path.join(APP, 'mobile/ui/screens/NewTripFlow.js')).default;
  const nt = require(path.join(APP, 'mobile/ui/new-trip-model.cjs'));
  const ctx = {fx, sent, attempt: null};
  ctx.form = over => ({...nt.initialForm(), destination: DESTINATION, basePlace: 'fixture-base', days: 1, interests: ['art'], consent: true, ...over});
  ctx.mount = async props => {
    let r;
    const onAttempt = id => { ctx.attempt = id ?? ctx.attempt; };
    await act(async () => { r = TR.create(React.createElement(NewTripFlow, {api, onAttempt, onCancel() {}, onSaved() {}, ...props})); });
    return r;
  };
  return ctx;
}
async function propose(ctx, over) {
  const r = await ctx.mount({initial: ctx.form(over)});
  await act(async () => press(r, 'اقترح البرنامج'));
  await settle();
  return r;
}
async function createStep(ctx) {
  const r = await propose(ctx);
  const s = shown(r);
  assert.match(s, PLAN);
  for (const t of ['حديقة اختبار اصطناعية', 'متحف اختبار اصطناعي', 'سوق اختبار اصطناعي']) assert.ok(s.includes(t), t);
  assert.deepEqual(bareText(r.toJSON()), []);
  assert.deepEqual(ctx.sent, ['POST jobs']);
}
async function resumeStep(ctx) {
  const before = ctx.sent.length;
  const r = await ctx.mount({resume: {requestId: ctx.attempt, destination: DESTINATION}});
  await settle();
  assert.match(shown(r), PLAN);
  assert.deepEqual(bareText(r.toJSON()), []);
  assert.equal(ctx.sent.length, before, 'nothing sent on resume');
}
async function unknownStep(ctx) {
  const before = ctx.sent.length;
  const r = await ctx.mount({resume: {requestId: '99999999-9999-4999-8999-999999999999', destination: DESTINATION}});
  await settle();
  assert.match(shown(r), /لم نجد هذا الطلب/);
  assert.ok(r.root.findAll(n => n.type === 'TextInput' && n.props.value === DESTINATION).length > 0, 'destination kept');
  assert.equal(ctx.sent.length, before);
}
// The traveler sets 19:00 on the form itself: two taps on «إنقاص ينتهي» from the 20:00 default.
async function windowStep(ctx) {
  const r = await ctx.mount({initial: ctx.form()});
  // «ساعات اليوم» sits under «تفاصيل إضافية» (owner, 11 Dec): open it as a traveler would.
  if (!shown(r).includes('إخفاء التفاصيل الإضافية')) await act(async () => press(r, 'تفاصيل إضافية'));
  assert.ok(shown(r).includes('ساعات اليوم'), 'the day hours are reachable');
  for (let i = 0; i < 2; i++) await act(async () => pressLabel(r, 'إنقاص ينتهي'));
  assert.ok(shown(r).includes('19:00'), 'the form shows 19:00');
  await act(async () => press(r, 'اقترح البرنامج'));
  await settle();
  assert.match(shown(r), PLAN);
  assert.match(shown(r), /09:00–19:00/);
  assert.deepEqual(bareText(r.toJSON()), []);
}
async function refusedStep(ctx) {
  const r = await propose(ctx, {end: '18:00'});
  assert.doesNotMatch(shown(r), /REFERENCE_FIXTURE_INPUT_INVALID|\(400\)/);
}
async function boundaryStep() {
  const {default: ScreenBoundary, BOUNDARY_TEXT} = require(path.join(APP, 'mobile/ui/ScreenBoundary.js'));
  const Broken = () => { throw new TypeError("Cannot read properties of undefined (reading 'candidates')"); };
  let r;
  await act(async () => { r = TR.create(React.createElement(ScreenBoundary, {onBack() {}}, React.createElement(Broken))); });
  assert.ok(shown(r).includes(BOUNDARY_TEXT.title));
  assert.deepEqual(bareText(r.toJSON()), []);
}
// «ابدأ من أي شيء» (#583) with the flexible plan through its test transport (#615): destination only,
// consent, then the plan from the contract's own envelope, shown without bare text or dates, saved
// once with the contract's save body; a first answer of 503 is read back, not searched again.
async function flexibleStep() {
  const TripStart = require(path.join(APP, 'mobile/ui/screens/TripStart.js')).default;
  const T = JSON.parse(fs.readFileSync(path.join(APP, 'contracts/examples/proposed/unified-trip-fixture-transport.json'), 'utf8'));
  const calls = [], saved = [], kept = [];
  // The envelope answers with the request id the app sent.
  const envelope = body => ({...T.draftReady, requestId: body.requestId, outcome: {...T.draftReady.outcome, requestId: body.requestId, plan: {...T.draftReady.outcome.plan, experiences: [{title: 'قصر الحمراء', stopId: 'g', reason: 'مثال اصطناعي', sourceIds: []}], estimatedCost: {min: 20000, max: 26000, currency: 'SAR', unit: 'party', basis: 'مثال اصطناعي'}}}});
  const fixture = {
    start: async body => { calls.push(['start', body]); throw Object.assign(new Error('x'), {status: 503, body: {error: 'FIXTURE_UNAVAILABLE'}}); },
    recover: async body => { calls.push(['recover', body]); return envelope(body); },
    save: async body => { saved.push(body); return T.saved; },
  };
  let r;
  await act(async () => { r = TR.create(React.createElement(TripStart, {account: {origin: 'الرياض', adults: 2, children: 1, ages: []}, onDated() { throw new Error('a flexible request is not dated'); }, onCancel() {}, fixture, onSaved: t => saved.push(t), onAttempt: (...a) => kept.push(a)})); });
  await act(async () => press(r, 'لديّ وجهة'));
  const input = r.root.findAll(n => n.type === 'TextInput' && n.props.accessibilityLabel === 'إلى أين؟')[0];
  await act(async () => input.props.onChangeText('إسبانيا'));
  // #607 (owner, 17 Dec): no consent tick; typing sends nothing, the press sends the current inputs.
  assert.equal(calls.length, 0, 'nothing sent before the press');
  assert.match(shown(r), /عند الضغط، تُرسل بيانات الرحلة الحالية لإعداد البرنامج\./);
  assert.doesNotMatch(shown(r), /أوافق على إرسال/);
  await act(async () => press(r, 'أعدّ رحلتي'));
  await settle();
  assert.deepEqual(calls.map(c => c[0]), ['start']);
  assert.deepEqual(kept, [[calls[0][1].requestId, 'إسبانيا', calls[0][1]]], 'the request kept on the device before it is sent (#320)');
  assert.match(shown(r), /لن نبدأ بحثًا جديدًا/);
  await act(async () => press(r, 'استرجع الخطة'));
  await settle();
  assert.deepEqual(calls.map(c => c[0]), ['start', 'recover'], 'an unknown result is read back, never searched again');
  assert.deepEqual(calls[1][1], calls[0][1], 'recovery sends the same request');
  const s = shown(r);
  for (const t of ['مدريد · 3 ليالٍ', 'غرناطة · ليلتان', 'قصر الحمراء', 'نحو 20,000 – 26,000 ر.س للمجموعة', 'غير مشمول في التقدير', 'حدّد التاريخين', 'احفظ في رحلاتي']) assert.ok(s.includes(t), t);
  assert.doesNotMatch(s, /\d{4}-\d{2}-\d{2}/, 'no date in a flexible plan');
  assert.deepEqual(bareText(r.toJSON()), []);
  await act(async () => press(r, 'احفظ في رحلاتي'));
  await settle();
  assert.deepEqual(saved[0], {...T.save, requestId: calls[0][1].requestId}, 'the contract save body for the plan shown');
  assert.equal(saved[1].id, T.saved.id, 'the shell is told which trip was saved');
}
// v28 (#618): a destination without dates comes back with dates the model suggests, labelled as
// suggested with the reason, the program on them as day cards, and the group cost; nothing bare.
async function suggestedStep() {
  const TripStart = require(path.join(APP, 'mobile/ui/screens/TripStart.js')).default;
  const V = JSON.parse(fs.readFileSync(path.join(APP, 'contracts/examples/proposed/unified-v28-suggested-trip.json'), 'utf8'));
  const fixture = {
    start: async body => ({...V.draftReady, requestId: body.requestId, outcome: {...V.draftReady.outcome, requestId: body.requestId}}),
    recover: async () => { throw new Error('not needed'); }, save: async () => V.saved,
  };
  let r;
  await act(async () => { r = TR.create(React.createElement(TripStart, {account: {origin: 'الرياض', adults: 2, children: 1, ages: []}, onDated() {}, onCancel() {}, fixture, initialStage: 'request', initialDestination: 'مدريد وإشبيلية'})); });
  await act(async () => press(r, 'أعدّ رحلتي'));
  await settle();
  const s = shown(r);
  for (const t of ['تواريخ مقترحة', '22 – 25 ديسمبر', 'لا تصبح تاريخي رحلتك حتى تحددهما أنت.', 'البرنامج على التواريخ المقترحة', 'الثلاثاء 22 ديسمبر', 'للمجموعة', 'احفظ في رحلاتي']) assert.ok(s.includes(t), t);
  assert.deepEqual(bareText(r.toJSON()), []);
}
// #320: a flexible request kept when the app closed is read back as it was sent; never started again.
async function flexibleResumeStep() {
  const TripStart = require(path.join(APP, 'mobile/ui/screens/TripStart.js')).default;
  const fx = require(path.join(APP, 'mobile/ui/unified-fixture-client.cjs'));
  const V = JSON.parse(fs.readFileSync(path.join(APP, 'contracts/examples/proposed/unified-v28-suggested-trip.json'), 'utf8'));
  const body = V.request, steps = [], kept = [];
  const fixture = {
    start: async () => { steps.push('start'); throw new Error('a resumed request is never started again'); },
    recover: async b => { steps.push(['recover', b]); return V.draftReady; }, save: async () => V.saved,
  };
  const resume = fx.flexibleResume({v: 1, requestId: body.requestId, destination: 'مدريد وإشبيلية', savedAt: 1, flexible: {body}});
  let r;
  await act(async () => { r = TR.create(React.createElement(TripStart, {onDated() {}, onCancel() {}, fixture, resume, onAttempt: (...a) => kept.push(a)})); });
  await settle();
  assert.deepEqual(steps, [['recover', body]]);
  // A re-render with a new handler (the shell's) does not send again.
  await act(async () => r.update(React.createElement(TripStart, {onDated() {}, onCancel() {}, fixture, resume, onAttempt: (...a) => kept.push(a)})));
  await settle();
  assert.equal(steps.length, 1);
  const s = shown(r);
  for (const t of ['مدريد وإشبيلية', 'تواريخ مقترحة', '22 – 25 ديسمبر', 'احفظ في رحلاتي']) assert.ok(s.includes(t), t);
  assert.deepEqual(kept, [], 'a plan not yet saved stays resumable');
  assert.deepEqual(bareText(r.toJSON()), []);
}
const STEPS = [
  ['create: the model plan, 3 visits, no bare text', createStep],
  ['resume the same request: the same plan, no new request', resumeStep],
  ['resume an unknown request: a message, the destination kept, no new request', unknownStep],
  ['the owner window 09:00–19:00 set on the form: the model plan', windowStep],
  ['refused input (a 09:00–18:00 window this fixture does not serve): words, not a code', refusedStep],
  ['a render error inside ScreenBoundary is a message, not a crash', boundaryStep],
  ['start from a destination only: sent on the press, an unknown result read back, the flexible plan, saved once', flexibleStep],
  ['v28: suggested dates with their reason, the program on them and the group cost', suggestedStep],
  ['#320: a flexible request kept when the app closed is read back, not started again', flexibleResumeStep],
];

async function main() {
  const ctx = await setup();
  const quiet = console.error;
  console.error = () => {};
  const results = [];
  for (const [name, run] of STEPS) {
    try { await run(ctx); results.push(`PASS ${name}`); } catch (e) { results.push(`FAIL ${name}: ${String(e.message).split('\n')[0]}`); }
  }
  console.error = quiet;
  ctx.fx.server.close(); ctx.fx.cleanup?.();
  console.log(results.join('\n'));
  console.log(`app code: ${APP}`);
  process.exit(results.some(x => x.startsWith('FAIL')) ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
