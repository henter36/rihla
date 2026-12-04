import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import h from '../mobile/active-form.cjs';
import {localClock} from '../mobile/trip-presentation.cjs';
import {createFixtureServer} from '../server/device-fixture.mjs';
const now=Date.parse('2027-01-02T09:45:00Z');
const day={id:'d1',date:'2027-01-02',zone:'Europe/Madrid',start:540,end:900,mode:'walk'};
const template={dayId:'d1',date:day.date,zone:day.zone,baseRevision:2,completedIds:['done'],activities:[{id:'done',start:600,duration:25,completed:true,protected:true,place:'fixture-park'},{id:'flex',start:665,duration:15,protected:false,place:'fixture-workshop'},{id:'fixed',start:720,duration:30,protected:true,place:'fixture-museum'}],endPlace:'fixture-base'};
function filled(t,d,n){let f=h.initializeActive(t,d,n);f={...f,currentId:'fixture-station',capturedAt:new Date(n).toISOString()};for(const a of h.stopRows(t,f))f.stops[a.activityId]={placeId:a.label,confirmed:true,mode:a.activityId==='flex'?'transit':'walk'};return f}
test('active input preserves history, explicit modes and return, does not send route evidence',()=>{const f=filled(template,day,now),r=h.buildActive(template,day,f,now);assert.deepEqual(r.completedIds,['done']);assert.equal(r.stops[0].mode,'transit');assert.equal(r.stops.at(-1).activityId,'$return');assert.equal(r.order,undefined);assert.equal(r.current.placeId,'fixture-station');assert.throws(()=>h.buildActive(template,day,{...f,capturedAt:new Date(now-600001).toISOString()},now))});
test('protected skip, completed-history rollback and future completion rejected',()=>{const f=filled(template,day,now);assert.throws(()=>h.toggleSkip(template,f,'fixed'));assert.throws(()=>h.changeHistory(template,f,0,now));assert.throws(()=>h.changeHistory(template,f,2,now));const s=h.toggleSkip(template,f,'flex');assert.deepEqual(h.buildActive(template,day,s,now).skipIds,['flex']);assert.equal(h.reorder(template,f,'flex',1),f)});
test('approval exact skips, valid revision, unexpired review and explicit acceptance',()=>{const r={status:'active_replan_ready',canApprove:true,baseRevision:2,dayId:'d1',reviewId:'review',expiresAt:new Date(now+1000).toISOString(),skipped:[{id:'flex'}]};assert.deepEqual(h.activeApproval(template,r,true,now).acceptSkipIds,['flex']);assert.throws(()=>h.activeApproval(template,r,false,now));assert.throws(()=>h.activeApproval(template,r,true,now+1000));assert.throws(()=>h.activeApproval({...template,baseRevision:3},r,true,now))});
test('fixture active scenario is in progress in its synthetic timezone across UTC day boundaries',()=>{for(let i=0;i<24;i++){const n=now+i*3600000,d=h.fixtureActiveTrip(n).days[0];assert.equal(h.activeWindow(d,n),true);assert.ok(d.activities[0].start+d.activities[0].duration<localClock(d.zone,n).minute);assert.equal(d.activities[2].fixed,true)}});
test('fixture HTTP contract from active-day form to preview, skip and save, no real providers',async()=>{
 const f=createFixtureServer();f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 try{
  const root='http://127.0.0.1:'+f.server.address().port;
  async function req(path,data){const r=await fetch(root+path,{method:data===undefined?'GET':'POST',headers:{Authorization:'Bearer '+f.token,'Content-Type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});const j=await r.json();assert.ok(r.ok||r.status===422,JSON.stringify(j));return j}
  const n=Date.now(),scenario=h.fixtureActiveTrip(n),d=scenario.days[0],created=await req('/trips',scenario),path='/trips/'+created.trip.id,t=await req(path+'/active-replan?dayId=d1');
  let form=filled(t,d,Date.now());form=h.changeHistory(t,form,1,Date.now());for(const row of h.stopRows(t,form))form.stops[row.activityId]={placeId:row.label,confirmed:true,mode:row.activityId==='fixture-flex'?'transit':'walk'};
  const c=localClock(d.zone,n);form.ready=String(Math.floor((c.minute+30)/60)).padStart(2,'0')+':'+String((c.minute+30)%60).padStart(2,'0');
  const blocked=await req(path+'/active-replan',h.buildActive(t,d,form));assert.equal(blocked.canApprove,false);
  form=h.toggleSkip(t,form,'fixture-flex');
  const reviewed=await req(path+'/active-replan',h.buildActive(t,d,form));assert.equal(reviewed.canApprove,true,JSON.stringify(reviewed));assert.equal((await req(path+'/model')).revision,1);
  const saved=await req(path+'/active-approve',h.activeApproval(t,reviewed,true));assert.equal(saved.bookingChanged,false);assert.equal(saved.trip.revision,2);assert.equal(saved.trip.days[0].activities[0].completed,true);assert.deepEqual(saved.trip.days[0].activities[1],created.trip.days[0].activities[2]);assert.equal(saved.model.days[0].skippedActivities[0].activity.id,'fixture-flex');assert.ok(!JSON.stringify(saved.trip).includes('fixture-station'));
 }finally{await new Promise(resolve=>f.server.close(resolve))}
});
