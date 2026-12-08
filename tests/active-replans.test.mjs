import test from 'node:test';
import assert from 'node:assert/strict';
import {projectTrip} from '../server/trip-model.mjs';
import {createActiveReplans} from '../server/active-replans.mjs';
import {openStore} from '../server/store.mjs';
import {createServer} from '../server/index.mjs';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const date='2027-01-02',now=Date.parse(date+'T09:45:00Z'),clock=()=>now;
const completed={id:'done',title:'Completed visit',place:'Old venue',start:600,duration:25,completed:true};
const visit={id:'flex',title:'Manual event',place:'Hall',start:665,duration:15,earliest:650,latest:720,provenance:'user_added'};
const fixed={id:'booking',title:'Booking',place:'Museum',start:720,duration:30,fixed:true,bookingKey:'["provider","reference"]',bookingEvidence:'user'};
const trip={id:'t',revision:2,days:[{id:'d1',date,zone:'Europe/Madrid',start:540,end:900,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[completed,visit,fixed]},{id:'d2',date:'2027-01-03',zone:'Europe/Madrid',start:540,end:900,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[]}],routes:[]};
const endpoint=placeId=>({placeId,confirmed:true});
const stop=(activityId,label,mode,placeId)=>({activityId,label,mode,endpoint:endpoint(placeId)});
const input=(skip=false)=>({baseRevision:2,dayId:'d1',capturedAt:new Date(now).toISOString(),readyAt:646,current:endpoint('Current'),completedIds:['done'],skipIds:skip?['flex']:[],stops:[...(!skip?[stop('flex','Hall','transit','Hall')]:[]),stop('booking','Museum',skip?'transit':'walk','Museum'),stop('$return','Base','walk','Base')]});
function transit(minutes=34){return {status:'provider_response',source:'Google Maps',durationMinutes:minutes,legs:[{steps:[{travelMode:'TRANSIT',transitDetails:{stopDetails:{departureStop:{name:'Station A'},arrivalStop:{name:'Station B'},departureTime:date+'T09:55:00Z',arrivalTime:new Date(Date.parse(date+'T09:46:00Z')+minutes*60000).toISOString()},transitLine:{nameShort:'Train'}}}]}]}}
const walking=n=>({status:'provider_response',source:'Google Maps',durationMinutes:n});
const route=async x=>x.mode==='transit'?transit():walking(x.destinationPlaceId==='Museum'?15:10);
function dbFixture(t){const dir=mkdtempSync(join(tmpdir(),'rihla-active-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return join(dir,'trip.sqlite')}
test('missed train, completed visit and manual activity: future-only mixed mode, explicit approval and durable reopen',async t=>{
 const path=dbFixture(t);let db=openStore(path);db.create(trip);
 try{const calls=[],g=createActiveReplans({store:db,clock,route:async x=>{calls.push(x);return route(x)}});const p=await g.preview(trip,input());assert.equal(p.status,'active_replan_ready');assert.equal(p.legs[0].transit.boardings[0].departureLocal,655);assert.equal(p.legs[0].estimatedArrival,680);assert.equal(p.remaining[0].start,685);assert.equal(p.legs[1].bufferedArrival,720);assert.equal(calls.length,3);assert.equal(calls[0].originPlaceId,'Current');assert.ok(calls.every(x=>x.originPlaceId!=='Old venue'));assert.deepEqual(db.get('t'),trip);assert.throws(()=>g.approve(trip,{baseRevision:2,reviewId:p.reviewId,acceptChanges:false,acceptSkipIds:[]}),{code:'ACTIVE_APPROVAL_INVALID'});g.approve(trip,{baseRevision:2,reviewId:p.reviewId,acceptChanges:true,acceptSkipIds:[]});db.close();db=openStore(path);const saved=db.get('t');assert.equal(saved.revision,3);assert.deepEqual(saved.days[0].activities[0],completed);assert.deepEqual(saved.days[0].activities[2],fixed);assert.deepEqual(saved.days[1],trip.days[1]);assert.deepEqual(saved.routes,[]);assert.ok(!JSON.stringify(saved).includes('Current'));const m=db.getModel('t');assert.equal(m.days[0].items.filter(i=>i.kind==='transition')[1].mode,'transit');assert.equal(m.days[0].items.filter(i=>i.kind==='transition')[1].earliestDeparture,646);assert.equal(m.days[0].items.filter(i=>i.kind==='transition')[0].status,'historical_transition_not_rechecked');assert.throws(()=>g.approve(saved,{baseRevision:3,reviewId:p.reviewId,acceptChanges:true,acceptSkipIds:[]}),{code:'ACTIVE_REVIEW_STALE'})}finally{db.close()}
});
test('infeasible visit offers skip, new explicit review and exact skip approval keep booking unchanged',async()=>{const db=openStore(':memory:');try{db.create(trip);const g=createActiveReplans({store:db,clock,route:async x=>x.mode==='transit'?transit(x.destinationPlaceId==='Hall'?55:34):walking(15)});const blocked=await g.preview(trip,input());assert.equal(blocked.canApprove,false);assert.equal(blocked.options[0].activityId,'flex');assert.equal(db.get('t').days[0].activities.length,3);const p=await g.preview(trip,input(true));assert.equal(p.canApprove,true);assert.throws(()=>g.approve(trip,{baseRevision:2,reviewId:p.reviewId,acceptChanges:true,acceptSkipIds:[]}),{code:'ACTIVE_SKIP_APPROVAL_REQUIRED'});const r=g.approve(trip,{baseRevision:2,reviewId:p.reviewId,acceptChanges:true,acceptSkipIds:['flex']});assert.deepEqual(r.trip.days[0].activities,[completed,fixed]);assert.equal(r.model.days[0].skippedActivities[0].activity.id,'flex')}finally{db.close()}});
test('no direct route means no approval, no moved booking',async()=>{const g=createActiveReplans({clock,route:async()=>{throw Error('unavailable')}});const p=await g.preview(trip,input(true));assert.equal(p.canApprove,false);assert.equal(p.reviewId,undefined);assert.equal(trip.days[0].activities[2].start,720)});
test('stale clock, completed history forgery, protected skip, or passed departure rejected before provider',async()=>{let n=0;const g=createActiveReplans({clock,route:async()=>{n++;return walking(1)}});for(const x of [{...input(),capturedAt:date+'T09:00:00Z'},{...input(),completedIds:[]},{...input(),skipIds:['booking']},{...input(),readyAt:645},{...input(),baseRevision:1}])await assert.rejects(g.preview(trip,x));assert.equal(n,0)});
test('explicit completion of elapsed prefix only; newly reported history is not an independent verification',async()=>{const t=structuredClone(trip);delete t.days[0].activities[0].completed;const g=createActiveReplans({clock,route});const p=await g.preview(t,input());assert.equal(p.history[0].completed,true);assert.equal(t.days[0].activities[0].completed,undefined)});
test('stale approval after another saved edit or elapsed departure',async()=>{let n=now;const db=openStore(':memory:');try{db.create(trip);const g=createActiveReplans({store:db,clock:()=>n,route});const p=await g.preview(trip,input());db.addNote('t',{baseRevision:2,dayId:'d1',text:'New note'},'n');assert.throws(()=>g.approve(db.get('t'),{baseRevision:3,reviewId:p.reviewId,acceptChanges:true,acceptSkipIds:[]}),{code:'ACTIVE_REVIEW_STALE'});n+=60001;assert.throws(()=>g.approve(trip,{baseRevision:2,reviewId:p.reviewId,acceptChanges:true,acceptSkipIds:[]}),{code:'ACTIVE_REVIEW_STALE'})}finally{db.close()}});
test('authenticated HTTP active preview and approve, no location persisted',async()=>{const db=openStore(':memory:'),token='synthetic-active-token-1234';db.create(trip);const server=createServer({store:db,env:{},token,activeRoute:route,activeClock:clock});server.listen(0,'127.0.0.1');await once(server,'listening');try{const root='http://127.0.0.1:'+server.address().port+'/trips/t',post=(path,b,auth=true)=>fetch(root+path,{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(b)});assert.equal((await post('/active-replan',input(),false)).status,401);const res=await post('/active-replan',input());assert.equal(res.status,200);const p=await res.json();const save=await post('/active-approve',{baseRevision:2,reviewId:p.reviewId,acceptChanges:true,acceptSkipIds:[]});assert.equal(save.status,200);assert.equal(db.get('t').revision,3)}finally{await new Promise(resolve=>server.close(resolve));db.close()}});

test('#401 active template reuses exact saved station identities and never searches by label',()=>{
 const model=projectTrip(trip),day=model.days[0],visitId=day.items.find(i=>i.activityId==='flex').id;
 const rows=[{dayId:'d1',stopId:'$start',label:'Base',placeId:'old-hotel'},{dayId:'d1',stopId:'$end',label:'Base',placeId:'new-hotel'},{dayId:'d1',stopId:visitId,label:'Hall',placeId:'hall-id'},{dayId:'d2',stopId:'$start',label:'Base',placeId:'different-day'}];
 const calls=[],g=createActiveReplans({store:{listConfirmedPlaces:id=>{calls.push(id);return rows}},clock,route:async()=>{throw new Error('no route needed')}});
 const template=g.template(trip,'d1');
 assert.deepEqual(calls,['t']);
 assert.equal(template.startPlace,'Base');
 assert.equal(template.startSavedPlaceId,'old-hotel');
 assert.equal(template.endSavedPlaceId,'new-hotel');
 assert.equal(template.activities.find(a=>a.id==='flex').savedPlaceId,'hall-id');
 assert.equal(template.activities.find(a=>a.id==='booking').savedPlaceId,undefined);
 const stale=createActiveReplans({store:{listConfirmedPlaces:()=>[{...rows[2],label:'Other Hall'}]}});
 assert.equal(stale.template(trip,'d1').activities.find(a=>a.id==='flex').savedPlaceId,undefined);
});
