import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertSchema} from './contract-response-check.mjs';
import {matchFirstDatedSave} from '../server/unified-dated-save-match.mjs';

const example=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-dated-destination.json',import.meta.url),'utf8'));
const ownerId='fixture-A';
function fixture(){
 const {draft,save}=structuredClone(example);
 const input={ownerId,previewRow:{ownerId,snapshot:draft},command:save};
 const saved={ownerId,snapshot:{...structuredClone(draft),status:'saved'}};
 return {draft,save,input,saved};
}

test('first dated save matches a separate readback with the same owner and full preview',()=>{
 const {draft,save,input,saved}=fixture();
 assertSchema('UnifiedDatedDestinationSnapshotProposed',draft);
 assertSchema('UnifiedTripSaveProposed',save);
 assertSchema('UnifiedDatedDestinationSnapshotProposed',saved.snapshot);
 const match=matchFirstDatedSave(input);
 assert.equal(match.tripId,draft.tripId);
 assert.equal(match.revision,draft.revision);
 assert.equal(match.matchesReadback(JSON.parse(JSON.stringify(saved))),true);
 assert.equal(match.matchesReadback(input.previewRow),false);
 assert.equal(match.matchesReadback({...saved,ownerId:'fixture-B'}),false);
 assert.equal(match.matchesReadback(null),false);
 assert.deepEqual(draft,example.draft);
});

test('a different owner, another draft, a stale revision or update cannot reuse first save',()=>{
 const {input,draft,save}=fixture();
 assert.equal(matchFirstDatedSave({...input,ownerId:'fixture-B'}),null);
 for(const patch of [{requestId:draft.tripId},{draftId:draft.requestId},{resultRevision:2},
  {tripId:draft.tripId},{baseRevision:1},{tripId:draft.tripId,baseRevision:1},{ownerId}]){
  assert.equal(matchFirstDatedSave({...input,command:{...save,...patch}}),null);
 }
 for(const patch of [{revision:0},{tripId:draft.draftId},{status:'saved'},{bookingExecuted:true},
  {authorizationRef:'private'},{kind:'dated'},{readiness:'ready'}]){
  const previewRow={ownerId,snapshot:{...draft,...patch}};
  assert.equal(matchFirstDatedSave({...input,previewRow}),null);
 }
});

test('same revision does not mask loss or substitution of travel details',()=>{
 const {input,saved}=fixture();
 const match=matchFirstDatedSave(input);
 const changes=[
  s=>{s.tripId=s.draftId},
  s=>{s.requestId=s.tripId},
  s=>{s.context.origin={value:'الرياض',source:'typed'}},
  s=>{s.timing.endDate='2026-12-26'},
  s=>{s.journey.lodging[0].nights.pop()},
  s=>{s.journey.lodging[0].options.pop()},
  s=>{s.journey.intercity=[]},
  s=>{s.journey.referencePlan.days[1].visits[0].start++},
  s=>{s.journey.return.place=null},
  s=>{s.journey.pendingTravelDates.push('2026-12-25')}
 ];
 for(const change of changes){
  const row=structuredClone(saved);
  change(row.snapshot);
  assertSchema('UnifiedDatedDestinationSnapshotProposed',row.snapshot);
  assert.equal(match.matchesReadback(row),false);
 }
 assert.equal(match.matchesReadback(saved),true);
});

test('mutating a shared journey object after comparison starts cannot alter the expected snapshot',()=>{
 const {input,draft,saved}=fixture();
 const match=matchFirstDatedSave(input);
 draft.journey.lodging=[];
 assert.equal(match.matchesReadback({ownerId,snapshot:{...draft,status:'saved'}}),false);
 assert.equal(match.matchesReadback(saved),true);
});
