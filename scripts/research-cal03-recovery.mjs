// #603 Offline HTTP exercise for the staged #827 pair only. No web bundle,
// original receipt, API key, real booking, or private data in the summary.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createPrivateCalibrationTest} from '../tests/helpers/traveler-calibration.mjs';
import {openLocalWeb} from '../mobile/scripts/launch-traveler-calibration.mjs';

// Cut the connection before forwarding any headers. A transport error alone
// is insufficient evidence: observe exactly one committed response upstream.
async function session(host,root,action){
 const dropped=[],attempts=[];
 function intercept(req,res,url,reply){
  if(req.method!=='POST')return false;
  if(!url.pathname.endsWith('/approve')&&url.pathname!=='/itineraries/jobs')return false;
  dropped.push([url.pathname,reply.statusCode]);
  res.destroy();
  return true;
 }
 intercept.onRequest=(req,url)=>{
  if(req.method==='POST'&&!url.pathname.endsWith('/preview'))attempts.push(url.pathname);
 };
 const {base,server}=await openLocalWeb(host,root,intercept,true);
 try{
  const headers={Authorization:'Bearer '+host.accounts[0].token,'Content-Type':'application/json'};
  const send=(path,body)=>fetch(base+path,{method:body?'POST':'GET',headers,body:JSON.stringify(body),redirect:'error'});
  async function read(path,body){
   const response=await send(path,body);
   const value=await response.json();
   if(response.status===422&&path.endsWith('/preview')&&
      ['REFERENCE_EDIT_WINDOW_CONFLICT','REFERENCE_EDIT_TRANSPORT_REVIEW'].includes(value.error))return null;
   assert.equal(response.status,200);
   return value;
  }
  async function lose(path,body,status){
   await assert.rejects(send(path,body),{name:'TypeError'});
   assert.deepEqual(attempts,[path]);
   assert.deepEqual(dropped,[[path,status]]);
  }
  const health=await read('/health');
  assert.equal(health.openaiConfigured,false);
  assert.equal(health.providerResponses,'operator-pilot-test');
  assert.equal(health.database,'persistent_sqlite');
  return await action({read,lose,health});
 }finally{
  server.close();
  server.closeAllConnections();
 }
}

function checkCase(journey){
 const days=journey.referencePlan.days;
 assert.equal(days.length,4);
 assert.equal(days.flatMap(d=>d.visits).length,5);
 const day=days.find(d=>d.date==='2027-01-23');
 const fixed=day.visits.filter(v=>v.kind==='protected');
 assert.equal(day.zone,'Europe/Madrid');
 assert.equal(fixed.length,1);
 assert.equal(fixed[0].place.name,'متحف برادو');
 assert.equal(fixed[0].start,900);
 assert.equal(fixed[0].durationMinutes,60);
 const trains=journey.travelSegments.filter(s=>s.role==='intercity');
 assert.equal(trains.length,2);
 for(const train of trains){
  assert.equal(train.mode,'rail');
  assert.equal(train.departAt,null);
  assert.equal(train.arriveAt,null);
 }
 assert.equal(journey.bookingExecuted,false);
}

// Try neighbouring slots using only previews. Never assume a real visit
// has the time, position or spare capacity of the synthetic example.
function* nearbyChanges({revision,journey}){
 for(const day of journey.referencePlan.days){
  for(const visit of day.visits.filter(v=>v.kind==='place'&&v.protectedActivityId===null)){
   for(const proposedStart of [visit.start+15,visit.start-15]){
    if(proposedStart<day.start||proposedStart+visit.durationMinutes>day.end)continue;
    yield {baseRevision:revision,activityId:visit.id,proposedStart};
   }
  }
 }
}
async function selectEdit(read,path,model){
 for(const change of nearbyChanges(model)){
  const preview=await read(path+'preview',change);
  if(preview)return {change,preview};
 }
 throw new Error('NO_NEARBY_EDIT');
}
function expectedModel(model,{change,preview}){
 const next=structuredClone(model);
 const {impact}=preview;
 assert.equal(preview.bookingExecuted,false);
 assert.equal(preview.tripId,model.id);
 assert.equal(preview.activityId,change.activityId);
 assert.equal(preview.baseRevision,model.revision);
 assert.equal(impact.proposedStart,change.proposedStart);
 const day=next.journey.referencePlan.days.find(d=>d.id===impact.dayId);
 const visit=day.visits.find(v=>v.id===change.activityId);
 assert.equal(visit.kind,'place');
 assert.equal(visit.start,impact.previousStart);
 visit.start=change.proposedStart;
 for(const delta of impact.legs){
  const leg=day.legs.find(l=>l.id===delta.id);
  assert.ok(leg.fromId===visit.id||leg.toId===visit.id);
  assert.deepEqual(delta.before,{departAt:leg.departAt,arriveAt:leg.arriveAt});
  leg.departAt=delta.after.departAt;
  leg.arriveAt=delta.after.arriveAt;
 }
 next.revision++;
 return next;
}

async function reopen(read,status,id,revision){
 const job=await read(status);
 assert.equal(job.status,'saved');
 assert.equal(job.savedTripId,id);
 const {trips}=await read('/me/trips');
 assert.equal(trips.length,1);
 assert.equal(trips[0].id,id);
 assert.equal(trips[0].revision,revision);
 const model=await read('/trips/'+id+'/model');
 assert.equal(model.id,id);
 assert.equal(model.revision,revision);
 checkCase(model.journey);
 return model;
}
async function exercise(host,root){
 const jobs='/itineraries/jobs',status=jobs+'/'+host.input.requestId,draft='/itineraries/'+host.input.requestId;
 await session(host,root,({lose})=>lose(jobs,host.input,202));
 // restart closes the server, waits for its scheduled work and reopens
 // SQLite. No submission is repeated and no previous session is reused.
 let restarts=0;
 const restart=async(action,expired=false)=>{
  const next=await host.restart({listen:false,expired});
  restarts++;
  return session(next,root,action);
 };
 const original=await restart(async({read,lose})=>{
  const job=await read(status);
  assert.equal(job.status,'draft_ready');
  const view=await read(draft);
  assert.equal(view.trip.id,job.draftTripId);
  assert.equal(view.trip.revision,1);
  assert.equal(view.canApprove,true);
  checkCase(view.journey);
  await lose(draft+'/approve',{baseRevision:1,saveMode:'planning',acceptTentativeActivities:true},201);
  return view;
 });
 const id=original.trip.id,trip='/trips/'+id;
 const expected=await restart(async({read,lose})=>{
  const model=await reopen(read,status,id,2);
  assert.deepEqual(model.journey,original.journey);
  const path=trip+'/reference-visit-edit/';
  const edit=await selectEdit(read,path,model);
  const next=expectedModel(model,edit);
  assert.deepEqual(await read(trip+'/model'),model);
  await lose(path+'approve',{...edit.change,previewFingerprint:edit.preview.previewFingerprint},200);
  return next;
 });
 await restart(async({read,health})=>{
  assert.equal(health.calibrationReadOnly,true);
  assert.deepEqual(await reopen(read,status,id,3),expected);
 },true);
 assert.equal(host.generationCalls(),1);
 return {mode:'ISOLATED_HTTP',injectedCalls:host.generationCalls(),lostReplies:3,
  restarts,trips:1,revision:expected.revision,protected:'UNCHANGED',unknownTrains:2,finalReadOnly:true};
}

async function run(){
 const root=mkdtempSync(join(tmpdir(),'cal03-recovery-'));
 try{
  writeFileSync(join(root,'index.html'),'<html></html>');
  const host=createPrivateCalibrationTest();
  try{return await exercise(host,root)}finally{await host.close()}
 }finally{rmSync(root,{recursive:true,force:true})}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  assert.equal(process.argv.length,2);
  console.log(JSON.stringify(await run()));
 }catch(error){
  console.error(error.message==='NO_NEARBY_EDIT'?'CAL03_NO_NEARBY_EDIT':'CAL03_RECOVERY_REJECTED');
  process.exitCode=1;
 }
}
