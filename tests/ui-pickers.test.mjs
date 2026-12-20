import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import pm from '../mobile/ui/picker-model.cjs';
import f from '../mobile/ui/format.cjs';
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

test('any minute can be picked without typing: 16:40, 00:05, 23:59 keep their minute', () => {
  assert.equal(pm.ALL_MINUTES.length, 60);
  assert.equal(pm.withMinute(pm.withHour('', 16), 40), '16:40');
  assert.equal(pm.withMinute(pm.withHour('', 0), 5), '00:05');
  assert.equal(pm.withMinute(pm.withHour('', 23), 59), '23:59');
  assert.equal(pm.withHour('16:40', 17), '17:40', 'changing the hour keeps a non-quarter minute');
  assert.deepEqual(pm.timeOptions('00:05').minutes.map(m => m.label), ['00', '05', '15', '30', '45']);
  const src = read('mobile/ui/Pickers.js');
  assert.match(src, /'دقيقة أخرى'/);
  assert.match(src, /pm\.ALL_MINUTES\.map/);
});

test('the earliest start date is the traveler\'s local day, not UTC', () => {
  const justAfterMidnight = new Date(2026, 11, 9, 0, 30);
  assert.equal(pm.localToday(justAfterMidnight), '2026-12-09');
  assert.match(read('mobile/ui/screens/NewTripFlow.js'), /min=\{pm\.localToday\(\)\}/);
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

test('selected dates and trip end are readable in Arabic across years, while the calendar retains ISO values', () => {
  const days=pm.monthView(2026,11,{value:'2026-12-31'}).weeks.flat().filter(Boolean);
  const selected=days.find(d=>d.selected);
  assert.equal(selected.date,'2026-12-31');
  assert.equal(f.fullDate(selected.date),'31 ديسمبر 2026');
  assert.equal(f.fullDate('2027-01-02'),'2 يناير 2027');
  assert.equal(f.fullDate('2027-02-29'),null);
  assert.equal(f.fullDate(''),null);
  assert.match(read('mobile/ui/Pickers.js'),/fullDate\(value\)\?\?/);
  assert.match(read('mobile/ui/screens/NewTripFlow.js'),/f\.fullDate\(nt\.endDate\(form\)\)/);
  assert.match(read('mobile/ui/TripChoices.js'),/fullDate\(day\)\?\?/);
});
