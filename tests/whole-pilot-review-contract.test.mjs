import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateAgainst} from './helpers/contract-schema.mjs';
const source=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/whole-pilot-review-display.json',import.meta.url),'utf8'));
const schema='WholePilotReviewDisplayProposed';
const validate=view=>validateAgainst(schema,view);
test('operator-only review example supports an explicit diagnostic-only branch without a save identity',()=>{
 for(const view of [source.structured,source.diagnosticsOnly])assert.deepEqual(validate(view),[]);
 assert.equal(source.structured.dailyLegAudit[1].excluded,2);
 assert.equal(source.structured.candidate.referencePlan.days[1].legs.length,0);
});
test('review contract rejects write authority, private evidence and invented identity',()=>{
 for(const patch of [{eligibleForSave:true},{providerCalls:1},{bookingExecuted:true},{providerExecutionVerified:true},{recordedModel:'other'},{tripId:'synthetic'},{revision:1},{claimSha256:'synthetic'},{requestId:'11111111-1111-4111-8111-111111111111'}]){
  assert.ok(validate({...source.structured,...patch}).length>0);
 }
});
test('candidate shape and decision comparisons are explicit and internally consistent',()=>{
 for(const patch of [{candidate:null},{candidateDisplay:'diagnostics_only'},{resultMatches:false},{currentResult:'conditional_draft'},{currentResult:'conditional_draft',resultMatches:false}]){
  assert.ok(validate({...source.structured,...patch}).length>0);
 }
 assert.deepEqual(validate({...source.structured,currentResult:'conditional_draft',resultMatches:false,projectionMatches:false}),[]);
 const view=structuredClone(source.structured);
 view.dailyLegAudit[1].legs[0].retained=true;
 assert.ok(validate(view).length>0);
});
