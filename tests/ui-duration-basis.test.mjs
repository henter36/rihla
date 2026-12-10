// #485 / contract proposal #520 (owner-approved): «مدة تقديرية» beside a duration the model
// estimated, wherever a visit's length is shown; every other basis, or none, reads as before.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const dm = require('../mobile/ui/day-model.cjs');
const am = require('../mobile/ui/activity-model.cjs');
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const {cases} = JSON.parse(read('contracts/examples/proposed/activity-duration-basis.json'));

test('the proposed examples: only a model estimate is marked, the traveler and published ones are not', () => {
  assert.equal(dm.visitLength(cases.modelEstimate.modelItem), 'ساعة · مدة تقديرية');
  assert.equal(dm.visitLength(cases.startOnlyChanged.modelItem), 'ساعة · مدة تقديرية', 'moving the start keeps the basis');
  assert.equal(dm.visitLength(cases.travelerChangedDuration.modelItem), dm.duration(75), 'the traveler set it: no label');
  assert.equal(dm.visitLength(cases.published.modelItem), dm.duration(90));
  assert.equal(dm.visitLength(cases.legacy.modelItem), 'ساعة', 'no field (saved before): unchanged');
});

test('the label is for activities only, and never on an empty duration', () => {
  assert.equal(dm.visitLength({...cases.modelEstimate.modelItem, kind: 'booking'}), 'ساعة', 'a booking has its own times');
  assert.equal(dm.visitLength({...cases.modelEstimate.modelItem, duration: 0}), null);
  assert.equal(dm.visitLength(null), null);
});

test('the day card, the activity card and the new-trip draft all use the same length', () => {
  assert.match(read('mobile/ui/day-model.cjs'), /length:visitLength\(item\)/);
  assert.match(read('mobile/ui/activity-model.cjs'), /\{label:'المدة المقترحة',value:visitLength\(item\)\}/);
  assert.match(read('mobile/ui/new-trip-model.cjs'), /length: dm\.visitLength\(it\)/);
  assert.match(read('mobile/ui/screens/NewTripFlow.js'), /\{i\.length&&<Txt style=\{s\.caption\}>\{i\.length\}<\/Txt>\}/);
  assert.doesNotMatch(read('mobile/ui/day-model.cjs'), /durationBasis===('published'|"published"|'traveler')/, 'no wording for the other bases');
});
