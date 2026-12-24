import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prepareFlexibleConversionDecision} from '../server/unified-flexible-conversion-candidate.mjs';

function fixture(){
 const s=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-trip-lifecycle.json',import.meta.url),'utf8'));
 return {current:s.savedFlexible,baseSnapshot:structuredClone(s.savedFlexible),
  conversion:s.conversion,preview:s.preview,decision:s.approve,expected:s.savedDated,reject:s.reject};
}
test('conversion candidate matches the merged contract example and keeps the original context',()=>{
 const input=fixture(),before=structuredClone(input);
 const result=prepareFlexibleConversionDecision(input);
 assert.deepEqual(result,{status:'approved_candidate',trip:input.expected});
 assert.deepEqual(input,before);
});
test('rejecting a preview retains the original flexible record even if preview is not approvable',()=>{
 const input=fixture();input.decision=input.reject;input.preview.canApprove=false;
 const result=prepareFlexibleConversionDecision(input);
 assert.deepEqual(result,{status:'rejected',trip:input.current});
 assert.notEqual(result.trip,input.current);
});
test('changed revision, context or preview identity cannot approve a stale conversion',()=>{
 for(const change of [
  x=>{x.current.revision++},
  x=>{x.current.context.selectedPlaceRefs.push('p2')},
  x=>{x.decision.previewId=x.current.id},
  x=>{x.preview.requestId=x.current.requestId}
 ]){
  const input=fixture();change(input);
  assert.throws(()=>prepareFlexibleConversionDecision(input),{code:'UNIFIED_CONVERSION_STALE'});
 }
});
test('unapprovable, inconsistent dates or missing booking references cannot yield a dated candidate',()=>{
 for(const change of [
  x=>{x.preview.canApprove=false},
  x=>{x.preview.journey.endDate='2026-12-26'},
  x=>{x.preview.timing.startDate=null},
  x=>{x.preview.timing.startDate='2026-02-30'},
  x=>{x.preview.protectedBookingRefs.push('unexpected')},
  x=>{x.preview.journey.bookingExecuted=true}
 ]){
  const input=fixture();change(input);const before=structuredClone(input);
  assert.throws(()=>prepareFlexibleConversionDecision(input),{code:'UNIFIED_CONVERSION_REVIEW_REQUIRED'});
  assert.deepEqual(input,before);
 }
});

function withKnownDate(field,value){
 const input=fixture();
 input.current.timing[field]=value;
 input.baseSnapshot=structuredClone(input.current);
 return input;
}
test('filling either missing travel date retains the previously chosen date',()=>{
 for(const field of ['startDate','endDate']){
  const input=withKnownDate(field,fixture().conversion[field]);
  const result=prepareFlexibleConversionDecision(input);
  assert.equal(result.trip.timing[field],input.current.timing[field]);
  assert.deepEqual(result.trip.context,input.current.context);
 }
});
test('changing a known date requires an exact disclosed change but is not permanently forbidden',()=>{
 for(const [field,before] of [['startDate','2026-12-21'],['endDate','2026-12-26']]){
  const input=withKnownDate(field,before),after=input.preview.timing[field];
  assert.throws(()=>prepareFlexibleConversionDecision(input),{code:'UNIFIED_CONVERSION_REVIEW_REQUIRED'});
  input.preview.changes.push({field:'timing.'+field,before,after:'2026-12-27',reason:'تعديل صريح في الاختبار'});
  assert.throws(()=>prepareFlexibleConversionDecision(input),{code:'UNIFIED_CONVERSION_REVIEW_REQUIRED'});
  input.preview.changes.at(-1).after=after;
  assert.equal(prepareFlexibleConversionDecision(input).trip.timing[field],after);
  input.decision=input.reject;
  assert.deepEqual(prepareFlexibleConversionDecision(input),{status:'rejected',trip:input.current});
 }
});

test('conversion cannot approve overlapping visits even when the preview claims it can',()=>{
 const input=fixture(),day=input.preview.journey.referencePlan.days[0];
 const original=day.visits[0];
 day.visits.push({...structuredClone(original),id:'overlapping-visit',start:original.start+15});
 const before=structuredClone(input);
 assert.throws(()=>prepareFlexibleConversionDecision(input),{code:'UNIFIED_CONVERSION_REVIEW_REQUIRED'});
 assert.deepEqual(input,before);
 input.decision=input.reject;
 assert.deepEqual(prepareFlexibleConversionDecision(input),{status:'rejected',trip:input.current});
});

test('conversion uses the existing day boundary check without rescheduling',()=>{
 const input=fixture(),day=input.preview.journey.referencePlan.days[0];
 day.visits[0].durationMinutes=day.end-day.visits[0].start+1;
 const before=structuredClone(input);
 assert.throws(()=>prepareFlexibleConversionDecision(input),{code:'UNIFIED_CONVERSION_REVIEW_REQUIRED'});
 assert.deepEqual(input,before);
});
