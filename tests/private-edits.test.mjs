import test from 'node:test';
import assert from 'node:assert/strict';
import {previewPrivateEdit} from '../server/private-edits.mjs';
import {createItineraryGeneration} from '../server/itinerary-generation.mjs';
import {createRouteReviews} from '../server/route-review.mjs';
import {openStore} from '../server/store.mjs';
import {createServer} from '../server/index.mjs';
import {once} from 'node:events';
import presentation from '../mobile/trip-presentation.cjs';
const now=Date.parse('2027-01-01T00:00:00Z'),clock=()=>now,date='2027-01-02';
const fixed={id:'fixed',title:'Booking',place:'Museum',start:720,duration:60,fixed:true,bookingKey:'["p","ref"]',bookingEvidence:'user'};
const trip={id:'trip',revision:1,days:[{id:'d1',date,zone:'Europe/Madrid',startPlace:'Base',endPlace:'Base',start:540,end:1080,mode:'walk',activities:[fixed]},{id:'d2',date:'2027-01-03',zone:'Europe/Madrid',startPlace:'Base',endPlace:'Base',start:540,end:1080,mode:'walk',activities:[]}],routes:[]};
const add={kind:'add',baseRevision:1,dayId:'d1',title:'Local event',place:'Hall',duration:15,start:600};
const preview=(t,b)=>previewPrivateEdit(t,b,{now});
const route=async()=>({status:'provider_response',source:'Google Maps',durationMinutes:5});
function selection(r,t,p){const s=r.template(t,p);delete s.canApprove;for(const d of s.days)for(const stop of d.stops){stop.confirmed=true;stop.placeId=stop.label}return s}
test('manual event without discovery is private, with route review and durable save',async()=>{const db=openStore(':memory:');try{db.create(trip);const p=preview(trip,add),a=p.proposal.next.days[0].activities[0];assert.equal(a.provenance,'user_added');assert.deepEqual(p.proposal.next.days[0].activities[1],fixed);assert.equal(db.get(trip.id).days[0].activities.length,1);const r=createRouteReviews({clock,route});const review=await r.review(trip,'p',p.proposal,selection(r,trip,p.proposal));assert.equal(review.canApprove,true);r.approve(trip,'p',p.proposal,review.reviewId,db.saveRouteReviewed);assert.equal(db.get(trip.id).revision,2);assert.equal(db.getModel(trip.id).days[0].items.find(x=>x.activityId===a.id).status,'user_added_unverified');assert.deepEqual(db.get(trip.id).days[0].activities[1],fixed)}finally{db.close()}});
test('conflict with booking returns alternative slots without moving fixed time',()=>{const p=preview(trip,{...add,start:730});assert.equal(p.status,'edit_conflict');assert.ok(p.alternativeSlots.length);assert.equal(trip.days[0].activities[0].start,720);assert.equal(p.canApprove,false)});
test('missing time auto-selects tentative free slot; missing location or duration remains unscheduled',()=>{const p=preview(trip,{...add,start:undefined});assert.equal(p.status,'edit_preview');assert.equal(p.proposal.next.days[0].activities[0].start,540);const q=preview(trip,{...add,place:null,duration:null});assert.deepEqual(q.missing,['PLACE_REQUIRED','DURATION_REQUIRED']);assert.equal(q.saved,false);assert.equal(q.proposal,undefined)});
test('manual activity moves between days; source-based visit requires date evidence',()=>{const p=preview(trip,add),t=p.proposal.next,a=t.days[0].activities[0];const m=preview(t,{kind:'move',baseRevision:1,activityId:a.id,dayId:'d2',start:600});assert.equal(m.status,'edit_preview');assert.deepEqual(m.proposal.next.days[0].activities,[fixed]);assert.equal(m.proposal.next.days[1].activities[0].id,a.id);const other=structuredClone(t);delete other.days[0].activities[0].provenance;assert.throws(()=>preview(other,{kind:'move',baseRevision:1,activityId:a.id,dayId:'d2',start:600}),{code:'EDIT_DATE_EVIDENCE_REQUIRED'})});
test('protected and stale edits rejected, removal preview does not write',()=>{assert.throws(()=>preview(trip,{kind:'remove',baseRevision:1,activityId:'fixed'}),{code:'EDIT_PROTECTED_ACTIVITY'});assert.throws(()=>preview(trip,{...add,baseRevision:2}),{code:'EDIT_REVISION_CONFLICT'});const p=preview(trip,add),t=p.proposal.next,a=t.days[0].activities[0],removed=preview(t,{kind:'remove',baseRevision:1,activityId:a.id});assert.equal(removed.proposal.next.days[0].activities.length,1);assert.equal(t.days[0].activities.length,2)});
test('hard preferences not bypassed by unknown user-added price or suitability',()=>{const p=previewPrivateEdit(trip,add,{now,preferences:{dailyAdmissionBudget:{currency:'EUR',amount:20},maxEffort:'low'}});assert.equal(p.status,'edit_conflict');assert.ok(p.issues.some(i=>i.code==='EFFORT_UNKNOWN'))});
test('generated draft changes require explicit acceptance and invalidate prior route reference',async()=>{
 const db=openStore(':memory:');
 const raw={requestId:'11111111-1111-4111-8111-111111111111',destination:'City',startDate:date,endDate:date,planning:{basePlace:'Base',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date,title:'Fixed',place:'Museum',start:720,duration:60}],consent:true};
 try{
  const g=createItineraryGeneration({store:db,clock,researcher:async()=>({activities:[],preview:{trip:{days:[]}}}),route});
  const first=await g.generate(raw),s=presentation.routeSelection(g.template(raw.requestId));
  for(const d of s.days){
   for(const stop of d.stops){stop.confirmed=true;stop.placeId=stop.label}
  }
  const r=await g.review(raw.requestId,s);
  assert.equal(r.canApprove,true);
  const p=g.editPreview(raw.requestId,add);
  assert.equal(g.read(raw.requestId).trip.revision,1);
  const changed=g.editAccept(raw.requestId,{editId:p.editId,baseRevision:1});
  assert.equal(changed.trip.revision,2);
  assert.equal(changed.trip.days[0].activities.length,2);
  assert.throws(()=>g.editAccept(raw.requestId,{editId:p.editId,baseRevision:1}),{code:'GENERATION_EDIT_STALE'});
  assert.throws(()=>g.approve(raw.requestId,{reviewId:r.reviewId,acceptTentativeActivities:true}),{code:'ROUTE_REVIEW_REQUIRED'});
  const template2=g.template(raw.requestId);
  assert.ok(template2.days[0].stops.some(stop=>stop.savedPlaceId==='Museum'));
  const s2=presentation.routeSelection(template2);
  for(const d of s2.days){
   for(const stop of d.stops){stop.confirmed=true;stop.placeId=stop.label}
  }
  const rr=await g.review(raw.requestId,s2);
  g.approve(raw.requestId,{reviewId:rr.reviewId,acceptTentativeActivities:true});
  assert.equal(db.get(first.trip.id).revision,3);
  assert.equal(db.get(first.trip.id).days[0].activities[0].provenance,'user_added');
 }finally{db.close()}
});
test('HTTP private edit authenticated; legacy approval cannot bypass route review even with one label',async()=>{const db=openStore(':memory:'),t=structuredClone(trip);t.days=t.days.slice(0,1);t.days[0].activities=[];db.create(t);const token='test-edit-token-1234',server=createServer({store:db,token,env:{},planningClock:clock});server.listen(0,'127.0.0.1');await once(server,'listening');try{const root='http://127.0.0.1:'+server.address().port+'/trips/trip',post=(path,b,auth=true)=>fetch(root+path,{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(b)});assert.equal((await post('/edit-preview',add,false)).status,401);const r=await post('/edit-preview',{...add,place:'Base'});assert.equal(r.status,201);const p=await r.json();assert.equal((await post('/proposals/'+p.id+'/approve',{})).status,409);assert.equal(db.get('trip').days[0].activities.length,0)}finally{await new Promise(resolve=>server.close(resolve));db.close()}});
