// #21: the iPhone run on build 3 could not ask for a 19:00 day end — the form had no field for it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {assertSchema} from './contract-response-check.mjs';
const require = createRequire(import.meta.url);
const nt = require('../mobile/ui/new-trip-model.cjs');
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-06T08:00:00Z');
const ID = '3f2b8c1e-5d4a-4b6c-9e7f-0a1b2c3d4e5f';
const filled = () => ({...nt.initialForm(NOW), destination: 'مدريد التجريبية', zone: 'Europe/Madrid', basePlace: 'fixture-base', interests: ['culture'], consent: true});

test('day hours: default 09:00–20:00; steppers keep at least two hours', () => {
  const h = nt.dayHours(filled());
  assert.deepEqual([h.start, h.end, h.step], [540, 1200, 30]);
  assert.equal(h.text, '09:00–20:00');
  assert.equal(h.startMax, h.end - 120);
  assert.equal(h.endMin, h.start + 120);
  assert.ok(h.endMax < 1440, 'parseTime refuses 24:00');
});

test('day hours: ending at 19:00 reaches the request as 1140', () => {
  const form = nt.setDayHour(filled(), 'end', 1140);
  assert.equal(form.end, '19:00');
  const body = nt.buildRequest(form, ID, NOW);
  assertSchema('GenerationInput', body);
  assert.deepEqual([body.planning.start, body.planning.end], [540, 1140]);
});

test('day hours: out-of-range values leave the form unchanged', () => {
  const base = filled();
  assert.equal(nt.setDayHour(base, 'end', 600), base, 'shorter than two hours');
  assert.equal(nt.setDayHour(base, 'start', 1140), base, 'start too close to end');
  assert.equal(nt.setDayHour(base, 'end', 1440), base);
  assert.equal(nt.setDayHour(base, 'end', 19.5), base);
  const late = nt.setDayHour(base, 'start', 600);
  assert.equal(late.start, '10:00');
  assert.equal(nt.check(late, NOW), null);
});

test('day hours: the form shows the section before fixed appointments', () => {
  const src = read('mobile/ui/screens/NewTripFlow.js');
  assert.match(src, /<DayHours form=\{form\} onChange=\{onChange\}\/>\s*<FixedAppointments/);
  assert.match(src, /ساعات اليوم/);
  assert.match(src, /label="يبدأ"[^>]*format=\{f\.clock\}/);
  assert.match(src, /label="ينتهي"[^>]*format=\{f\.clock\}/);
});
