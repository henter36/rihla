import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {datedJourneyRows} from '../mobile/ui/whole-journey.cjs';

const sample=()=>JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-dated-destination.json',import.meta.url))).draft.journey;
const room=j=>datedJourneyRows(j,'d1').at(-1).lines[0];

test('nightly estimates remain distinct from transport amounts and observed prices',()=>{
  const j=sample();
  assert.match(room(j),/تقدير النموذج للميزانية · 120 EUR للغرفة لليلة الواحدة · لا يمثل عرض سعر/);
  const rail=datedJourneyRows(j,'d3')[0];
  assert.match(rail.title,/55 EUR للشخص/);
  assert.doesNotMatch([rail.title,...rail.lines].join(' '),/لليلة الواحدة/);
});

test('an observation crossing midnight has an explicit UTC day and clock',()=>{
  const j=sample();
  const option=j.lodging[0].options[0];
  option.priceEvidence=null;
  option.pricePerNight.fetchedAt='2026-12-22T01:12:00+03:00';
  assert.match(room(j),/سعر مرصود · 120 EUR للغرفة لليلة الواحدة · رُصد في 21 ديسمبر 2026 .*22:12.* بالتوقيت العالمي/);
  for(const stamp of [null,'2026-12-22T01:12:00','1Z','invalidZ']){
    option.pricePerNight.fetchedAt=stamp;
    assert.match(room(j),/السعر غير محدد/);
    assert.doesNotMatch(room(j),/120 EUR/);
  }
});
