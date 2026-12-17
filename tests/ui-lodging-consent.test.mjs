// Owner, 11 Dec 21:42: the lodging is sent to the model (#581). The traveler's consent says so,
// before anything leaves the phone; the form never claims the lodging stays on the device.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const nt = require('../mobile/ui/new-trip-model.cjs');
const src = readFileSync(new URL('../mobile/ui/screens/NewTripFlow.js', import.meta.url), 'utf8');

// #607 (owner, 17 Dec): no consent tick; a note under «اقترح البرنامج» says the press sends the trip.
test('the lodging is said to be sent, and no text claims it is not', () => {
  assert.doesNotMatch(src, /أوافق على إرسال/);
  assert.match(src, /<Button title="اقترح البرنامج"[^\n]*\n {3}<Txt style=\{s\.caption\}>\{nt\.SEND_NOTE\}<\/Txt>/);
  assert.equal(nt.SEND_NOTE, 'عند الضغط، تُرسل بيانات الرحلة الحالية لإعداد البرنامج.');
  assert.match(src, /ويُرسل لإعداد البرنامج وحساب الانتقالات/);
  assert.doesNotMatch(src, /لا يُرسل مكان إقامتك|لا يُرسل لمحرك البحث/);
});

test('no tick is needed: the form alone decides, and the lodging is in the request', () => {
  const form = {...nt.initialForm(), destination: 'مدريد', basePlace: 'فندق', interests: ['culture']};
  assert.equal('consent' in form, false);
  assert.equal(nt.check(form), null);
  assert.equal(nt.buildRequest(form, '3f2b8c1e-5d4a-4b6c-9e7f-0a1b2c3d4e5f').planning.basePlace, 'فندق');
});
