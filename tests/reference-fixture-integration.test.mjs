import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openOwnedStore} from '../server/owned-store.mjs';
import {generationJobAccess} from '../server/generation-job-store.mjs';
import {runReferencePlanFixture} from '../server/reference-plan-task-transport.mjs';
import {completeReferenceFixtureFromResponse} from '../server/reference-fixture-integration.mjs';

const now=Date.parse('2027-01-01T00:00:00Z'),id='11111111-1111-4111-8111-111111111111',tripId='22222222-2222-4222-8222-222222222222';
const fact={basis:'model_estimate',citations:[]};
const place={name:'Fixture station',address:null,identity:fact,location:fact};
const endPlace={...place,name:'Fixture hotel'};
const visit={id:'v1',title:'Protected appointment',place,kind:'protected',protectedActivityId:'owned-1',
 start:600,durationMinutes:60,duration:fact,dateEvidence:fact,hours:fact,openingStart:null,openingEnd:null,
 summary:null,price:null,priceEvidence:fact,availability:'unknown',availabilityEvidence:fact,note:null};
const day={id:'d1',date:'2027-01-02',zone:'Europe/Madrid',city:'Fixture',start:540,end:720,
 startPlace:place,endPlace,visits:[visit],legs:[
 {id:'l1',fromId:'d1:start',toId:'v1',mode:'rail',departAt:'2027-01-02T09:00:00+01:00',
 arriveAt:'2027-01-02T09:45:00+01:00',durationMinutes:45,duration:fact,note:null},
 {id:'l2',fromId:'v1',toId:'d1:end',mode:'walk',departAt:'2027-01-02T11:00:00+01:00',
 arriveAt:'2027-01-02T11:30:00+01:00',durationMinutes:30,duration:fact,note:null}
 ],preliminaryOptions:[],freeTimeNote:null};
const rawPlan={schemaVersion:1,result:'plan',days:[day],question:null};
const ownedAppointments=[{id:'owned-1',date:day.date,zone:day.zone,title:visit.title,place:place.name,start:600,durationMinutes:60}];
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-reference-integration-')),path=join(dir,'db.sqlite');
 const owner=openOwnedStore(path,{ownerId:'owner_A',clock:()=>now}),db=new DatabaseSync(path);
 t.after(()=>{db.close();owner.close();rmSync(dir,{recursive:true,force:true})});
 const store=generationJobAccess(db,'owner_A',{clock:()=>now,referenceFixtures:true});
 store.claimGenerationJob(id,'synthetic reference request');
 return {path,store,requestId:id,tripId,revision:1,expiresAt:now+1800000,ownedAppointments};
}
async function responseFor(value){
 const raw={status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]};
 return runReferencePlanFixture({request:'synthetic reference request'},
  {env:{OPENAI_MODEL:'fixture-discovery',RIHLA_PLAN_MODEL:'fixture-planning',OPENAI_API_KEY:'fixture'},fetcher:async()=>({ok:true,json:async()=>raw})});
}
test('offline provider response to durable native draft and reopen, with protected visit and mixed transport',async t=>{
 const f=fixture(t);
 const result=completeReferenceFixtureFromResponse({...f,response:await responseFor(rawPlan)});
 assert.equal(result.status,'fixture_draft_stored');
 assert.equal(result.job.status,'draft_ready');
 assert.equal(result.plan.readiness,'conditional');
 const reopened=new DatabaseSync(f.path);
 try{
  const recovered=generationJobAccess(reopened,'owner_A',{clock:()=>now,referenceFixtures:true}).readReferenceGenerationFixture(id);
  assert.deepEqual(recovered.snapshot.referencePlan,result.plan);
  assert.deepEqual(recovered.snapshot.referencePlan.days[0].legs.map(l=>l.mode),['rail','walk']);
  assert.equal(recovered.snapshot.referencePlan.days[0].visits[0].protectedActivityId,'owned-1');
  assert.equal(recovered.snapshot.referencePlan.days[0].visits[0].start,600);
 }finally{reopened.close()}
});
test('model moving a protected appointment cannot complete a fixture',async t=>{
 const f=fixture(t),changed=structuredClone(rawPlan);
 changed.days[0].visits[0].start=601;
 const result=completeReferenceFixtureFromResponse({...f,response:await responseFor(changed)});
 assert.equal(result.status,'fixture_review_needed');
 assert.ok(result.diagnostics.some(i=>i.code==='PROTECTED_CONFLICT'));
 assert.equal(f.store.readGenerationJob(id).status,'started');
 assert.equal(f.store.readReferenceGenerationFixture(id),null);
});
test('essential question never becomes a durable itinerary',async t=>{
 const f=fixture(t),question={schemaVersion:1,result:'needs_input',days:[],question:{question:'متى السفر؟',reason:'essential_date_missing'}};
 const result=completeReferenceFixtureFromResponse({...f,response:await responseFor(question)});
 assert.deepEqual(result,{status:'needs_input',...question.question});
 assert.equal(f.store.readReferenceGenerationFixture(id),null);
});
