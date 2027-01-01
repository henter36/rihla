// #21 (iPhone): RIHLA Dev closed (SIGABRT in ObjCTurboModule) at «اقترح البرنامج» and «استرجعه» on
// the --reference-model fixture. Cause, reproduced before the fix: the screen built the legacy draft
// view from the model-plan envelope (no `model`), the TypeError was uncaught, and a release build
// aborts on an uncaught render error. These checks fail on the code before #555 and pass now.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const nt = require('../mobile/ui/new-trip-model.cjs');
const env = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-journey-envelopes.json', import.meta.url), 'utf8'));
const src = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('the legacy draft view never throws on a model-plan envelope; it returns nothing', () => {
  assert.doesNotThrow(() => nt.draftView(env.draft));
  assert.equal(nt.draftView(env.draft), null);
  for (const odd of [undefined, null, {}, {model: {}}, {status: 'itinerary_draft'}]) assert.equal(nt.draftView(odd), null);
});

test('a refused input says what happened in words, never as a server code', () => {
  const text = nt.generationError(Object.assign(new Error('خطأ من الخادم (400)'), {status: 400, code: 'REFERENCE_FIXTURE_INPUT_INVALID'}));
  assert.ok(!text.includes('REFERENCE_FIXTURE_INPUT_INVALID') && !text.includes('(400)'), text);
  assert.match(text, /لم يُحفظ شيء/);
});

test('a resume of an unknown request explains, keeps the destination and sends nothing new', () => {
  assert.match(nt.resumeError({status: 404}), /ابدأ رحلة جديدة/);
  const flow = src('mobile/ui/screens/NewTripFlow.js');
  // The resumed form starts from the saved destination; a 404 stops the job, it does not generate.
  assert.match(flow, /resume\?\{\.\.\.nt\.initialForm\(\),destination:resume\.destination\}/);
  const resume = flow.slice(flow.indexOf('begin.current=()=>{'), flow.indexOf('useEffect(()=>begin.current(),[]);'));
  assert.match(resume, /if\(e\?\.status===404\)return missingJob\(\);/);
  assert.match(flow, /const missingJob=\(\)=>\{if\(!restorePrevious\(\)\)stopJob\(gj\.NOT_FOUND\)\}/);
});

test('a render error in the new-trip flow or the saved model trip shows a message, not a closed app', () => {
  const shell = src('mobile/ui/AppShell.js');
  assert.match(shell, /<ScreenBoundary onBack=\{\(\)=>setNewTrip\(false\)\}><NewTripFlow /);
  assert.match(shell, /<ScreenBoundary key=\{program\.tripId\} onBack=\{\(\)=>setProgram\(null\)\}><ReferenceTrip /);
  const boundary = src('mobile/ui/ScreenBoundary.js');
  assert.match(boundary, /static getDerivedStateFromError\(\)\{return \{failed:true\}\}/);
  assert.doesNotMatch(boundary, /approve|acceptJob|generate|clearPending|remember/, 'nothing is re-sent or forgotten');
});
