import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import whole from '../mobile/ui/whole-journey.cjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const unknown={basis:'unknown',verification:'unchecked',sourceIds:[],checkedAt:null};

function forDraftAndSaved(check){
  const draft=structuredClone(sample.draft);
  const saved=structuredClone(sample.saved);
  const expected=check(draft.journey);
  const actual=check(saved.journey);
  assert.deepEqual(actual,expected);
  assert.ok(whole.wholePlan(draft));
  assert.ok(whole.wholePlan(saved));
}

test('main flight with only departure known explicitly shows missing arrival, duration and cost',()=>{
  forDraftAndSaved(j=>{
    const flight=j.travelSegments[0];
    Object.assign(flight,{arriveAt:null,durationMinutes:null,duration:unknown,cost:null,costEvidence:unknown});
    const rows=whole.journeyRows(j,'d1');
    const row=rows[0];
    assert.match(row.title,/طيران.*المدة غير محددة.*السعر غير محدد/);
    assert.match(row.lines[0],/المغادرة 22 ديسمبر/);
    assert.match(row.lines[0],/وقت الوصول غير محدد/);
    assert.match(row.lines[0],/توقيت تقديري/);
    assert.equal(flight.arriveAt,null);
    return rows;
  });
});

test('missing departure and arrival are independent, without inventing an estimate',()=>{
  forDraftAndSaved(j=>{
    const flight=j.travelSegments[0];
    flight.departAt=null;
    const one=whole.journeyRows(j,'d1')[0].lines[0];
    assert.match(one,/وقت المغادرة غير محدد/);
    assert.match(one,/الوصول 22 ديسمبر/);
    flight.arriveAt=null;
    const neither=whole.journeyRows(j,'d1')[0].lines[0];
    assert.match(neither,/وقت المغادرة غير محدد/);
    assert.match(neither,/وقت الوصول غير محدد/);
    assert.doesNotMatch(neither,/توقيت تقديري/);
    return whole.journeyRows(j,'d1');
  });
});

test('travel alternatives distinguish estimated duration from missing duration and price',()=>{
  forDraftAndSaved(j=>{
    const rows=whole.journeyRows(j,'d3');
    assert.match(rows[0].lines[1],/بديل · سيارة · مدة تقديرية: 360 دقيقة/);
    assert.match(rows[0].lines[1],/تقدير النموذج للميزانية/);
    assert.match(rows[0].lines[2],/بديل · طيران · المدة غير محددة · السعر غير محدد/);
    return rows;
  });
});

test('a bound lodging night without options is visible but unrelated nights do not gain lodging',()=>{
  forDraftAndSaved(j=>{
    const group=j.lodging[0];
    Object.assign(group,{chosenOptionId:null,selection:'unselected',options:[]});
    const rows=whole.journeyRows(j,'d2');
    assert.deepEqual(rows,[{title:'خيارات المبيت لهذه الليلة',lines:['خيارات المبيت غير محددة بعد']}]);
    assert.doesNotMatch(JSON.stringify(whole.journeyRows(j,'d4')),/خيارات المبيت/);
    j.lodging[1].options[0].pricePerNight=null;
    const other=whole.journeyRows(j,'d3').find(row=>row.title==='خيارات المبيت لهذه الليلة');
    assert.match(other.lines[0],/السعر غير محدد/);
    assert.match(other.lines[1],/تقدير النموذج للميزانية/);
    return {rows,other};
  });
});
