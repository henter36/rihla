// Owner, 11 Dec: the first step asks where, when and who; the rest is optional and folded
// («تفاصيل إضافية»). The number of travelers goes to GenerationInput.travelers.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {assertSchema} from './contract-response-check.mjs';
const require = createRequire(import.meta.url);
const nt = require('../mobile/ui/new-trip-model.cjs');
const src = readFileSync(new URL('../mobile/ui/screens/NewTripFlow.js', import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-06T08:00:00Z');
const ID = '3f2b8c1e-5d4a-4b6c-9e7f-0a1b2c3d4e5f';
const filled = over => ({...nt.initialForm(NOW), destination: 'إسطنبول', basePlace: 'فندق', consent: true, ...over});

test('travelers: one adult by default, sent as GenerationInput.travelers', () => {
  assert.deepEqual([nt.initialForm(NOW).adults, nt.initialForm(NOW).children], [1, 0]);
  const body = nt.buildRequest(filled({adults: 2, children: 1}), ID, NOW);
  assertSchema('GenerationInput', body);
  assert.deepEqual(body.travelers, {adults: 2, children: 1});
});

test('travelers: out-of-range counts are refused before any request', () => {
  assert.match(nt.check(filled({adults: 0}), NOW), /البالغين/);
  assert.match(nt.check(filled({children: -1}), NOW), /الأطفال/);
  assert.match(nt.check(filled({adults: nt.MAX_PARTY + 1}), NOW), /البالغين/);
  assert.equal(nt.check(filled({adults: 3, children: 2}), NOW), null);
});

test('no interest is needed: an empty selection is a valid request', () => {
  assert.equal(nt.check(filled({interests: []}), NOW), null);
});

test('the first step: where, when, who; the optional details folded after them', () => {
  const basics = src.slice(src.indexOf('function Basics('), src.indexOf('function Draft('));
  const at = t => basics.indexOf(t);
  assert.ok(at('إلى أين؟') < at('تاريخ البداية') && at('تاريخ البداية') < at('من المسافرون؟') && at('من المسافرون؟') < at('<MoreDetails'));
  assert.ok(!/<Chips label="الاهتمامات"|<DayHours|<FixedAppointments/.test(basics), 'optional sections are not in the first step');
  const more = src.slice(src.indexOf('function MoreDetails('), src.indexOf('function Basics('));
  for (const t of ['<Chips label="الاهتمامات"', 'إيقاع اليوم', 'label="التنقل"', '<DayHours', '<FixedAppointments']) assert.ok(more.includes(t), t);
  assert.match(more, /useState\(touched\)/, 'it opens by itself when something in it was already set');
  assert.match(more, /aria-expanded=\{open\}/);
});
