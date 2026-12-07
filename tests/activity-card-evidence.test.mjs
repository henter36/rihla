import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inspectSources} from '../server/research-source-inspection.mjs';
import {extractActivityCardEvidence} from '../server/activity-card-evidence.mjs';
import {projectTrip,projectGenerationTrip} from '../server/trip-model.mjs';
import {createItineraryGeneration} from '../server/itinerary-generation.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {assertSchema} from './contract-response-check.mjs';
const now=Date.parse('2027-01-01T08:00:00Z'),url='https://agenda.example.org/event',retrievedAt=new Date(now).toISOString();
const input={startDate:'2027-01-02',endDate:'2027-01-03',planning:{zone:'Europe/Madrid'}};
const card={id:'visit',name:'Flower Workshop',place:'Civic Centre',kind:'event',sources:[{url}]};
const description='Create a floral arrangement with seasonal flowers.';
const event={'@type':'Event',name:card.name,location:{name:card.place,address:{streetAddress:'Main Street 12',addressLocality:'Girona',postalCode:'17001',addressCountry:'ES'}},description,startDate:'2027-01-02T10:00:00+01:00',endDate:'2027-01-02T11:00:00+01:00'};
const trip={id:'trip-A',revision:2,days:[{id:'d1',date:input.startDate,zone:'Europe/Madrid',startPlace:'Base',endPlace:'Base',start:540,end:1080,mode:'walk',activities:[{id:card.id,title:card.name,place:card.place,start:600,duration:60}]}],routes:[]};
async function records(c=card,e=event){
 const html='<script type="application/ld+json">'+JSON.stringify(e)+'</script>';
 const inspection=await inspectSources({input,result:{cards:[c]}},{hosts:new Set(['agenda.example.org']),fetchPage:async()=>({url,html,retrievedAt})});
 return [{id:c.id,name:c.name,place:c.place,cardEvidence:extractActivityCardEvidence(c,inspection)}];
}
const visit=m=>m.days[0].items.find(i=>i.kind==='activity');
function check(m){
 assertSchema('TripModel',m);
 const a=visit(m);
 assert.equal(a.address,'Main Street 12, 17001, Girona, ES');
 assert.equal(a.summary.text,description);
 assert.equal(m.sources.find(s=>s.id===a.summary.sourceId).url,url);
 assert.ok(a.sourceRefs.includes(a.summary.sourceId));
 assert.equal(a.availabilityConfirmed,false);
}
test('direct linked public source feeds cards in the draft and survives owned approval, restart and note edit',async t=>{
 const evidence=await records();
 assert.equal(evidence[0].cardEvidence.length,2);
 check(projectTrip(trip,{research:true,evidenceRecords:evidence}));
 const dir=mkdtempSync(join(tmpdir(),'rihla-card-evidence-')),path=join(dir,'trips.sqlite');
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 let store=openOwnedStore(path,{ownerId:'owner_A',clock:()=>now});
 assert.equal(store.claimGeneration('req',now),true);
 store.finishGeneration('req','draft_ready');
 assert.equal(store.createGeneratedTrip('req',trip,1,[],['d1'],[],evidence),true);
 check(store.getModel(trip.id));store.close();
 store=openOwnedStore(path,{ownerId:'owner_A',clock:()=>now});t.after(()=>store.close());
 check(store.getModel(trip.id));
 const note=store.addNote(trip.id,{baseRevision:2,dayId:'d1',text:'Bring tickets'},'note');
 check(note.model);
 const exportRequest=store.generatePrivacyExport({kind:'export',confirm:true});
 assert.equal(store.readPrivacyExport(exportRequest.id).trips[0].cardEvidence.length,2);
 const changed=structuredClone(note.trip);changed.revision=4;changed.days[0].activities[0].place='Different branch';
 assert.equal(store.save(changed,3),true);
 assert.equal(visit(store.getModel(trip.id)).summary,undefined);
 const reverted=structuredClone(changed);reverted.revision=5;reverted.days[0].activities[0].place=card.place;
 assert.equal(store.save(reverted,4),true);
 assert.equal(visit(store.getModel(trip.id)).summary,undefined);
 const other=openOwnedStore(path,{ownerId:'owner_B'});try{assert.equal(other.getModel(trip.id),null)}finally{other.close()}
});
test('missing, mismatched or conflicting evidence is not invented or transferred to a different date',async()=>{
 const evidence=await records();
 const absent=projectTrip(trip);
 assertSchema('TripModel',absent);assert.equal(visit(absent).summary,undefined);
 const invalid=structuredClone(evidence);invalid[0].cardEvidence.find(r=>r.field==='summary').value=null;
 assert.equal(visit(projectTrip(trip,{research:true,evidenceRecords:invalid})).summary,undefined);
 const conflict=structuredClone(evidence);
 conflict[0].cardEvidence.push({...conflict[0].cardEvidence.find(r=>r.field==='address'),value:'Another branch, Girona, ES'});
 const m=projectTrip(trip,{research:true,evidenceRecords:conflict});
 assert.equal(visit(m).address,undefined);assert.equal(visit(m).summary.text,description);
 const moved=structuredClone(trip);moved.days[0].date=input.endDate;
 assert.equal(visit(projectTrip(moved,{research:true,evidenceRecords:evidence})).summary,undefined);
 const manual=structuredClone(trip);manual.days[0].activities[0].provenance='user_added';
 assert.equal(visit(projectTrip(manual,{research:true,evidenceRecords:evidence})).summary,undefined);
 assert.equal((await records(card,{...event,location:{name:'Other'}}))[0].cardEvidence.length,0);
 assert.equal((await records(card,{...event,description:'Write to private@example.org'}))[0].cardEvidence.some(r=>r.field==='summary'),false);
});

test('generation service passes linked evidence through its real approval path',async t=>{
 const evidence=(await records())[0],store=openOwnedStore(':memory:',{ownerId:'owner_A',clock:()=>now});
 t.after(()=>store.close());
 const result={activities:[{...evidence,status:'tentative_review_window',planningVisitMinutes:60,planningWindows:{[input.startDate]:{start:'10:00',end:'18:00'}},sourceReview:{eligibleDates:[input.startDate],excludedDates:[],conflicts:[]},issues:[],fields:[{url,field:'venue',value:card.place}]}],preview:{trip:{days:[]}}};
 const service=createItineraryGeneration({store,clock:()=>now,researcher:async()=>result,route:async()=>({status:'provider_response',source:'Google Maps',durationMinutes:5})});
 const requestId='11111111-1111-4111-8111-111111111111';
 const draft=await service.generate({requestId,destination:'Girona',startDate:input.startDate,endDate:input.startDate,planning:{basePlace:'Base',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},consent:true});
 check(draft.model);
 const selection=service.template(requestId);delete selection.canApprove;
 for(const day of selection.days){
  for(const stop of day.stops){stop.placeId=stop.label==='Base'?'base':'workshop';stop.confirmed=true}
 }
 const reviewed=await service.review(requestId,selection);
 assert.equal(reviewed.canApprove,true);
 service.approve(requestId,{reviewId:reviewed.reviewId,acceptTentativeActivities:true});
 check(store.getModel(draft.trip.id));
 assert.equal(visit(store.getModel(draft.trip.id)).placeId,'workshop');
});
test('a labeled venue page can populate a reusable description without a new provider call',async()=>{
 const c={...card,name:'Flower Garden',place:'Public Garden',kind:'place'};
 const html='<h1>Flower Garden</h1><p>Location: Public Garden</p><p>Address: Park Lane, Girona</p><p>Description: Walk through seasonal flower beds.</p>';
 const inspection=await inspectSources({input,result:{cards:[c]}},{hosts:new Set(['agenda.example.org']),fetchPage:async()=>({url,html,retrievedAt})});
 const evidence=extractActivityCardEvidence(c,inspection);
 assert.deepEqual(evidence.map(r=>r.field),['address','summary']);
 assert.ok(evidence.every(r=>r.date===null));
 const other={...c,place:'Different Garden'};
 assert.deepEqual(extractActivityCardEvidence(other,inspection),[]);
 const restricted='https://maps.google.com/place';
 const bad={...inspection,pages:inspection.pages.map(p=>({...p,url:restricted}))};
 assert.deepEqual(extractActivityCardEvidence({...c,sources:[{url:restricted}]},bad),[]);
});

test('a candidate selected after more than 100 focused records keeps its sources and stored card evidence',async t=>{
 const selected=(await records())[0],pool=Array.from({length:120},(_,i)=>({id:'unused-'+i,name:'Unused '+i,place:'Other '+i}));
 pool.push({...selected,fields:[{url,field:'venue',value:card.place}]});
 const model=projectGenerationTrip(trip,pool);
 check(model);
 assert.equal(model.candidates.length,121);
 assert.ok(model.candidates.some(c=>c.activityId===selected.id));
 assert.throws(()=>projectTrip(trip,{research:true,evidenceRecords:pool}),{code:'TRIP_EVIDENCE_INVALID'});
 assert.throws(()=>projectGenerationTrip(trip,[...pool,selected]),{code:'TRIP_EVIDENCE_INVALID'});
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock:()=>now});
 t.after(()=>store.close());
 assert.equal(store.claimGeneration('large-pool',now),true);
 store.finishGeneration('large-pool','draft_ready');
 assert.equal(store.createGeneratedTrip('large-pool',trip,1,[],['d1'],[],pool),true);
 check(store.getModel(trip.id));
 assert.equal(store.getModel(trip.id).candidates.length,0);
});
