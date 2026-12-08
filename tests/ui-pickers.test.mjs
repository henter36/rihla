import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import pm from '../mobile/ui/picker-model.cjs';
import fm from '../mobile/ui/fixed-model.cjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('time picker produces the same "HH:MM" the forms already validate', () => {
  assert.equal(pm.withHour('', 16), '16:00');
  assert.equal(pm.withMinute('16:00', 30), '16:30');
  assert.equal(pm.withMinute('', 45, 9), '09:45', 'a minute first takes a sensible hour');
  assert.equal(pm.withHour('16:30', 7), '07:30', 'changing the hour keeps the minute');
  const o = pm.timeOptions('16:40');
  assert.equal(o.hours.length, 24);
  assert.deepEqual(o.minutes.map(m => m.label), ['00', '15', '30', '40', '45'], 'a booked 16:40 stays selectable');
  assert.equal(pm.timeOptions('25:00').hour, null);
  const form = {...fm.blank({startDate: '2026-12-20', days: 3}), title: 'عرض', place: 'المسرح', start: pm.withMinute(pm.withHour('', 16), 30)};
  assert.equal(form.start, '16:30');
});

test('date picker: real month grid, Sunday first, days before today disabled, ISO value', () => {
  const v = pm.monthView(2026, 11, {value: '2026-12-20', min: '2026-12-08'});
  assert.equal(v.title, 'ديسمبر 2026');
  assert.equal(v.weeks[0].findIndex(Boolean), 2, '1 Dec 2026 is a Tuesday');
  const days = v.weeks.flat().filter(Boolean);
  assert.equal(days.length, 31);
  assert.equal(days.find(d => d.date === '2026-12-07').disabled, true);
  assert.equal(days.find(d => d.date === '2026-12-08').disabled, false);
  assert.equal(days.find(d => d.date === '2026-12-20').selected, true);
  assert.deepEqual(pm.shiftMonth(2026, 11, 1), {year: 2027, month: 0});
  assert.deepEqual(pm.startMonth('', '2026-12-08'), {year: 2026, month: 11});
  assert.equal(pm.parseDate('2026-02-30'), null);
});

test('no screen asks the traveler to type a time or a date', () => {
  for (const f of ['NewTripFlow', 'EditFlow', 'BookingsScreen', 'ReturnPlanFlow', 'FixedOnTrip', 'LodgingFlow']) {
    const src = read(`mobile/ui/screens/${f}.js`);
    assert.doesNotMatch(src, /placeholder="\d{2}:\d{2}"/, `${f}: typed time`);
    assert.doesNotMatch(src, /placeholder="\d{4}-\d{2}-\d{2}"/, `${f}: typed date`);
    assert.match(src, /<TimePicker /, f);
  }
  assert.match(read('mobile/ui/screens/NewTripFlow.js'), /<DatePicker label="تاريخ البداية"/);
});
