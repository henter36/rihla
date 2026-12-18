import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createVisitHoursRefresh} from '../server/visit-hours-task-bridge.mjs';
import {visitHoursTaskDefinition} from '../server/visit-hours-task-definition.mjs';
import {initializeWishlistEvidence,wishlistEvidenceAccess,wishlistCandidate} from '../server/wishlist-evidence.mjs';

const now=Date.parse('2026-12-18T08:00:00Z');
const zone='Europe/Madrid',dates=['2027-01-01','2027-01-02'];
const item={id:'w1',title:'Museo de Prueba',place:'Calle Mayor 1, Madrid',duration:45,note:'private note',source:'discovery',candidateId:'private candidate'};
const context={tripId:'trip-1',timeZone:zone,locationConsent:true,previous:null};
const official='https://museo.example/horario',calendar='https://municipio.example/calendario';
const fact=url=>({basis:'source_reported',citations:[{url,quote:'Public claim'}]});
const makeDay=(date,extra={})=>({date,kind:'regular',kindBasis:fact(calendar),status:'open',openingStart:600,openingEnd:700,hours:fact(official),...extra});
const result=()=>({schemaVersion:1,place:{name:item.title,address:item.place,identity:fact(official)},timeZone:zone,days:dates.map(date=>makeDay(date))});
const identity=()=>{const {task,version,fingerprint}=visitHoursTaskDefinition();return {task,version,fingerprint}};
function envelope(value=result(),sources=[official,calendar]){
 return {runId:'trusted-run',identity:identity(),raw:{status:'completed',output:[
  {type:'web_search_call',status:'completed',action:{sources:sources.map(url=>({url}))}},
  {type:'message',content:[{type:'output_text',text:JSON.stringify(value),annotations:[]}]}
 ]}};
}
const refreshWith=response=>createVisitHoursRefresh({dispatch:async()=>response,clock:()=>now});

test('dispatch gets only the place, requested dates and zone as model input; server receipt binds evidence',async()=>{
 let calls=0;
 const refresh=createVisitHoursRefresh({clock:()=>now,dispatch:async request=>{
  calls++;
  assert.deepEqual(request.scope,{tripId:'trip-1',wishlistItemId:'w1',locationConsent:true});
  assert.deepEqual(request.input,{place:{title:item.title,place:item.place},timeZone:zone,dates});
  assert.deepEqual(request.definition,visitHoursTaskDefinition());
  return envelope();
 }});
 const evidence=await refresh(item,dates,context);
 assert.equal(calls,1);
 assert.equal(evidence.sourceRef,'visit_hours:trusted-run');
 assert.equal(evidence.version,1);
 assert.deepEqual(evidence.windows,dates.map(date=>({date,start:600,end:700})));
});

test('an explicit dispatcher is required and a transport failure never triggers a retry',async()=>{
 assert.throws(()=>createVisitHoursRefresh(),{code:'VISIT_HOURS_DISPATCH_REQUIRED'});
 let calls=0;
 const refresh=createVisitHoursRefresh({dispatch:async()=>{calls++;throw new Error('uncertain outcome')}});
 await assert.rejects(refresh(item,dates,context),/uncertain outcome/);
 assert.equal(calls,1);
});

test('invalid task identity, no server run, incomplete response and refusal are rejected',async()=>{
 const wrong=envelope();wrong.identity.version++;
 const missing=envelope();delete missing.runId;
 const incomplete=envelope();incomplete.raw.status='incomplete';
 const refusal=envelope();refusal.raw.output[1].content=[{type:'refusal',refusal:'no'}];
 for(const [response,code] of [[wrong,'REFERENCE_DEFINITION_MISMATCH'],[missing,'VISIT_HOURS_RUN_REQUIRED'],
  [incomplete,'REFERENCE_RESPONSE_INCOMPLETE'],[refusal,'REFERENCE_RESPONSE_REFUSED']]){
  await assert.rejects(refreshWith(response)(item,dates,context),{code});
 }
});

test('JSON links alone or a failed search do not establish evidence',async()=>{
 const noSearch=envelope();noSearch.raw.output.shift();
 await assert.rejects(refreshWith(noSearch)(item,dates,context),{code:'VISIT_HOURS_SEARCH_REQUIRED'});
 const failed=envelope();failed.raw.output[0].status='failed';
 await assert.rejects(refreshWith(failed)(item,dates,context),{code:'VISIT_HOURS_SEARCH_REQUIRED'});
 const missingIdentity=envelope(result(),[calendar]);
 await assert.rejects(refreshWith(missingIdentity)(item,dates,context),{code:'VISIT_HOURS_IDENTITY'});
});

test('an unobserved hours citation is unproven but other grounded dates remain available',async()=>{
 const value=result();value.days[0].hours=fact('https://unobserved.example/hours');
 const evidence=await refreshWith(envelope(value))(item,dates,context);
 assert.deepEqual(evidence.days[dates[0]],{status:'unproven',kind:'regular'});
 assert.deepEqual(evidence.windows,[{date:dates[1],start:600,end:700}]);
});

test('unobserved day classification stays unknown, output annotation may corroborate an observed URL',async()=>{
 const response=envelope(result(),[official]);
 const evidence=await refreshWith(response)(item,dates,context);
 assert.equal(evidence.days[dates[0]].kind,'unknown');
 response.raw.output[1].content[0].annotations=[{type:'url_citation',url:calendar}];
 const grounded=await refreshWith(response)(item,dates,context);
 assert.equal(grounded.days[dates[0]].kind,'regular');
});

test('malformed model citations are not laundered by downgrading an unobserved source',async()=>{
 const value=result();value.days[0].hours=fact('http://invalid.example/hours');
 await assert.rejects(refreshWith(envelope(value))(item,dates,context),{code:'VISIT_HOURS_SHAPE'});
 value.days[0].hours=fact('https://unobserved.example/hours');
 value.days[0].hours.citations[0].quote='';
 await assert.rejects(refreshWith(envelope(value))(item,dates,context),{code:'VISIT_HOURS_SHAPE'});
});

test('wishlistCandidate refreshes once and reuses the grounded evidence without dispatching again',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 initializeWishlistEvidence(db,true);
 const evidence=wishlistEvidenceAccess(db,'owner-1',{owned:true});
 const trip={id:'trip-1',revision:7,days:dates.map((date,i)=>({id:'d'+i,date,zone}))};
 const wishlist={tripId:trip.id,revision:2,items:[item]};
 db.exec('CREATE TABLE owned_wishlists(owner_id TEXT,trip_id TEXT,revision INTEGER,body TEXT)');
 db.prepare('INSERT INTO owned_wishlists VALUES(?,?,?,?)').run('owner-1',trip.id,wishlist.revision,JSON.stringify(wishlist.items));
 let calls=0;
 const refresh=createVisitHoursRefresh({clock:()=>now,dispatch:async()=>{calls++;return envelope()}});
 const args={trip,wishlist,evidence,input:{baseRevision:7,wishlistRevision:2,wishlistItemId:item.id},
  now,tripLocationConsent:true,refresh};
 const first=await wishlistCandidate(args);
 assert.equal(first.status,'refreshed');
 assert.equal(first.candidate.openingWindows.length,2);
 const second=await wishlistCandidate({...args,now:now+3600000});
 assert.equal(second.status,'fresh');
 assert.equal(calls,1);
});
