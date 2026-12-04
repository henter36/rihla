import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../server/store.mjs';
import {openOperations} from '../server/operations.mjs';
import {createServer} from '../server/index.mjs';
import {fixtureFetch} from '../server/device-fixture.mjs';
import {localClock} from '../mobile/trip-presentation.cjs';
import presentation from '../mobile/trip-presentation.cjs';
import generation from '../mobile/generation-form.cjs';
import places from '../mobile/place-selection.cjs';
import active from '../mobile/active-form.cjs';
const date='2027-01-02',before=Date.parse('2027-01-01T08:00:00Z'),token='synthetic-acceptance-token-123456';
const time=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
const record=(id,name,place,start,end)=>({id,name,place,status:'tentative_review_window',planningVisitMinutes:30,planningWindows:{[date]:{start,end}},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]},issues:[],fields:[]});
async function harness(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-acceptance-')),dbPath=join(dir,'trip.sqlite');
 let db=openStore(dbPath),ops=openOperations(join(dir,'ops.sqlite')),server,base,clock=before,failRoutes=false,researchCalls=0,providerCalls=[];
 const fetcher=async(url,options)=>{
  // Never delegate to network. Only the known synthetic provider adapter.
  providerCalls.push({url,body:JSON.parse(options.body)});
  if(failRoutes&&url.endsWith(':computeRoutes'))return new Response(JSON.stringify({error:{message:'synthetic outage'}}),{status:503});
  return fixtureFetch(url,options);
 };
 const researcher=async input=>{researchCalls++;assert.equal(input.planning.basePlace,'مركز الوجهة');return {activities:[record('park','Park','fixture-park','10:00','11:00'),record('culture','Culture','fixture-museum','13:00','14:00')],preview:{trip:{days:[]}}}};
 async function start(){
  server=createServer({store:db,observer:ops,env:{GOOGLE_MAPS_API_KEY:'synthetic-key-not-valid'},token,fetcher,generationResearcher:researcher,planningClock:()=>clock});
  server.listen(0,'127.0.0.1');await once(server,'listening');base='http://127.0.0.1:'+server.address().port;
 }
 async function stop(){if(server){const s=server;server=null;await new Promise(resolve=>s.close(resolve));}if(db){db.close();db=null}}
 t.after(async()=>{await stop();ops.close();rmSync(dir,{recursive:true,force:true})});
 await start();
 async function req(path,data,status=200,authorized=true){
  const r=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(authorized?{Authorization:'Bearer '+token}:{})},...(data===undefined?{}:{body:JSON.stringify(data)})});
  const j=await r.json();assert.equal(r.status,status,JSON.stringify(j));assert.equal(r.headers.get('cache-control'),'no-store');assert.match(r.headers.get('x-rihla-trace-id'),/^[a-f0-9-]{36}$/);return j;
 }
 async function pick(label){
  const result=places.candidates(await req('/places/preview',places.placeQuery(label,'Synthetic city')));
  assert.equal(result.places.length,1);assert.equal(result.places[0].placeId,label);
  return places.selectPlace(result,label);
 }
 async function selection(path){
  let s=presentation.routeSelection(await req(path+'/route-review'));
  for(let i=0;i<s.days.length;i++)for(let j=0;j<s.days[i].stops.length;j++){const p=await pick(s.days[i].stops[j].label);s=presentation.changedStop(s,i,j,p.placeId,p.confirmed)}
  s.days[0].legs[1].mode='transit';assert.ok(presentation.selectionReady(s));return s;
 }
 return {req,pick,selection,get db(){return db},ops,providerCalls,get researchCalls(){return researchCalls},setClock:n=>{clock=n},setOutage:v=>{failRoutes=v},async restart(){await stop();db=openStore(dbPath);await start()}};
}
test('acceptance: one generated trip, discovery, protected booking, mixed route, active replan and durable reopen',async t=>{
 const h=await harness(t);
 const {req,pick,selection}=h;
 await req('/trips',undefined,401,false);
 const {requestId}=await req('/itineraries/request-id');
 const form={...generation.initialForm(true,before),startDate:date,endDate:date,zone:'Europe/Madrid',start:'09:00',end:'18:00',fixed:[]};
 const raw=generation.buildGeneration(form,requestId,true,before),path='/itineraries/'+requestId;
 const draft=await req('/itineraries/generate',raw);assert.equal(draft.coverage.scheduledActivities,2);assert.equal(draft.canApprove,false);
 // Recover after simulated loss of client state without a new provider call.
 assert.equal((await req(path)).trip.id,draft.trip.id);assert.equal(h.researchCalls,1);
 const s=await selection(path),review=await req(path+'/route-review',s);
 assert.ok(review.canApprove);assert.ok(review.legs.some(l=>l.mode==='transit'&&l.transit?.boardings?.length));
 const saved=await req(path+'/approve',{reviewId:review.reviewId,acceptTentativeActivities:true},201);
 const root='/trips/'+saved.trip.id;
 const imported=await req(root+'/bookings',{provider:'fixture',reference:'synthetic-reference',day:'d1',title:'Protected ticket',place:'fixture-ticket',start:900,duration:30,status:'confirmed'});
 assert.ok(imported.imported);const booking=imported.trip.days[0].activities.find(a=>a.bookingKey);assert.ok(booking.fixed);
 const found=await req('/discover/nearby',{query:'fixture-workshop',origin:{kind:'locality',locality:'Synthetic city'},consent:true});assert.ok(found.places.length);
 const place=found.places[0].placeId;assert.equal(place,'fixture-workshop');
 const edit=await req(root+'/edit-preview',{kind:'add',baseRevision:imported.trip.revision,dayId:'d1',title:'Discovered workshop',place,duration:20,start:720},201);
 assert.equal(edit.status,'edit_preview');assert.deepEqual(h.db.get(saved.trip.id),imported.trip);
 const ep=root+'/proposals/'+edit.id,es=await selection(ep),er=await req(ep+'/route-review',es);
 assert.equal(er.canApprove,true);assert.ok(er.legs.some(l=>l.mode==='transit'));assert.ok(er.legs.some(l=>l.mode==='walk'));
 await req(ep+'/approve',{},409);const accepted=await req(ep+'/route-approve',{reviewId:er.reviewId});
 assert.deepEqual(accepted.trip.days[0].activities.find(a=>a.bookingKey),booking);
 assert.equal(accepted.trip.days[0].activities.length,4);
 assert.deepEqual(accepted.trip.routes,[]);
 await h.restart();const restored=await req(root);assert.deepEqual(restored.trip,accepted.trip);
 // Advance the same synthetic journey, not the OS clock or the user's location.
 const day=restored.trip.days[0],park=day.activities.find(a=>a.id==='park');
 const minute=park.start+park.duration+5,instant=Date.parse(date+'T00:00:00Z')+(minute-60)*60000;
 h.setClock(instant);
 assert.equal(localClock(day.zone,instant).minute,minute);
 const template=await req(root+'/active-replan?dayId=d1');
 let f=active.initializeActive(template,day,instant);f=active.changeHistory(template,f,1,instant);
 f={...f,currentId:(await pick('fixture-station')).placeId,capturedAt:new Date(instant).toISOString(),ready:time(785)};
 for(const row of active.stopRows(template,f)){const p=await pick(row.label);f.stops[row.activityId]={...p,mode:row.activityId==='culture'?'transit':'walk'}}
 // At 13:05 the inserted workshop is overdue; routing must detect
 // the tight next visit, not alter the protected ticket.
 const blocked=await req(root+'/active-replan',active.buildActive(template,day,f,instant),422);
 assert.equal(blocked.canApprove,false);assert.equal(blocked.reviewId,undefined);
 assert.deepEqual((await req(root)).trip,restored.trip);
 // Explicit skip of the workshop frees the route to the protected ticket.
 // Culture's reviewed latest is 14:00; ready 13:05 + transit 15min +30min fits.
 const workshop=day.activities.find(a=>a.title==='Discovered workshop');
 f=active.toggleSkip(template,f,workshop.id);
 const rr=await req(root+'/active-replan',active.buildActive(template,day,f,instant));
 assert.equal(rr.canApprove,true);assert.ok(rr.legs.some(l=>l.mode==='transit'));
 const approval=active.activeApproval(template,rr,true,instant);
 await req(root+'/active-approve',{...approval,acceptSkipIds:[]},409);
 const final=await req(root+'/active-approve',approval);
 assert.deepEqual(final.trip.days[0].activities.find(a=>a.bookingKey),booking);
 assert.equal(final.trip.days[0].activities[0].completed,true);
 assert.equal(final.model.days[0].skippedActivities[0].activity.id,workshop.id);
 assert.equal(final.routeEvidencePersisted,false);assert.ok(!JSON.stringify(final.trip).includes('fixture-station'));
 await h.restart();assert.deepEqual((await req(root)).trip,final.trip);
 assert.equal((await req(root+'/model')).revision,final.trip.revision);
 assert.equal(h.researchCalls,1);assert.ok(h.providerCalls.every(c=>/^https:\/\/(?:places|routes)\.googleapis\.com\//.test(c.url)));
 const metrics=h.ops.summary().metrics;assert.ok(metrics.some(m=>m.operation==='active_approve'&&m.success===1));assert.ok(metrics.some(m=>m.operation==='provider_routes_compute_route'));
});
test('acceptance negative control: new blocked route review revokes previous successful reference; expired reference cannot save',async t=>{
 const h=await harness(t),{req,selection}=h,{requestId}=await req('/itineraries/request-id');
 const f={...generation.initialForm(true,before),startDate:date,endDate:date,zone:'Europe/Madrid',start:'09:00',end:'18:00'};
 const path='/itineraries/'+requestId,d=await req('/itineraries/generate',generation.buildGeneration(f,requestId,true,before)),s=await selection(path);
 const first=await req(path+'/route-review',s);assert.equal(first.canApprove,true);
 h.setOutage(true);
 const blocked=await req(path+'/route-review',s,422);assert.equal(blocked.canApprove,false);
 await req(path+'/approve',{reviewId:first.reviewId,acceptTentativeActivities:true},409);
 assert.equal(h.db.list().length,0);
 h.setOutage(false);const fresh=await req(path+'/route-review',s);assert.ok(fresh.canApprove);
 h.setClock(before+600001);await req(path+'/approve',{reviewId:fresh.reviewId,acceptTentativeActivities:true},409);
 assert.equal(h.db.list().length,0);assert.equal((await req(path)).trip.id,d.trip.id);
});
