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
