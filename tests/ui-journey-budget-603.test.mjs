import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {journeyRows} from '../mobile/ui/whole-journey.cjs';

test('unpriced travel keeps each alternative and nightly estimate separate in draft and saved views',()=>{
 const example=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url)));
 for(const {journey:j} of [example.draft,example.saved]){
  const segment=j.travelSegments[0],group=j.lodging[0];
  const [hotel]=group.options;
  group.options.push({...hotel,id:'unpriced',name:'خيار آخر',pricePerNight:null});
  const alternative={mode:'flight',durationMinutes:null,cost:null};
  segment.alternatives=[alternative,{...alternative,cost:{amount:250,currency:'SAR',unit:'person'},
   costEvidence:{basis:'model_estimate'}},{...alternative,mode:'rail'}];
  const snapshot=structuredClone(j);
  const rows=journeyRows(j,j.referencePlan.days[0].id,{timeline:true});
  const outbound=rows.find(row=>row.title.startsWith('الذهاب'));
  assert.match(outbound.title,/السعر غير محدد/);
  const options=outbound.lines.filter(line=>line.startsWith('بديل · '));
  assert.equal(options.length,3);
  assert.match(options[0],/السعر غير محدد/);
  assert.match(options[1],/250 SAR للشخص · لا يمثل عرض سعر/);
  assert.match(options[2],/قطار.*السعر غير محدد/);
  const stay=rows.find(row=>row.title.includes('المبيت'));
  assert.match(stay.lines[0],/120 EUR للغرفة لليلة الواحدة/);
  assert.match(stay.lines.at(-1),/خيار آخر.*السعر غير محدد/);
  assert.deepEqual(j,snapshot);
 }
});
