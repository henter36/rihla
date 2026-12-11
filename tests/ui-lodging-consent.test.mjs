// Owner, 11 Dec 21:42: the lodging is sent to the model (#581). The traveler's consent says so,
// before anything leaves the phone; the form never claims the lodging stays on the device.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const nt = require('../mobile/ui/new-trip-model.cjs');
const src = readFileSync(new URL('../mobile/ui/screens/NewTripFlow.js', import.meta.url), 'utf8');

test('the consent names the lodging, and no text claims it is not sent', () => {
  assert.match(src, /أوافق على إرسال الوجهة والتواريخ والاهتمامات ومكان إقامتك لإعداد البرنامج\./);
  assert.match(src, /ويُرسل لإعداد البرنامج وحساب الانتقالات/);
  assert.doesNotMatch(src, /لا يُرسل مكان إقامتك|لا يُرسل لمحرك البحث/);
});

test('without consent nothing is built, and the message names the lodging too', () => {
  const form = {...nt.initialForm(), destination: 'مدريد', basePlace: 'فندق', interests: ['culture'], consent: false};
  assert.match(nt.check(form), /ومكان إقامتك/);
});
