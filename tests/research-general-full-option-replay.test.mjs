import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {openGeneralOperatorAccess} from '../server/reference-general-operator-access.mjs';
import {syntheticTravelerAnswer} from '../scripts/research-general-traveler-answer-fixture.mjs';
import {readGeneralOperatorStore} from '../scripts/research-general-operator-readback.mjs';
import {replayNativeTravelerArchive,replayAllNativeTravelerArchives} from '../scripts/research-general-traveler-answer-replay.mjs';
import {jsonHash} from '../server/reference-general-rehearsal-record.mjs';

const owner='private-full-owner',model='synthetic-only';
const rates={inputUsdPerMillion:1,cachedUsdPerMillion:0.1,outputUsdPerMillion:2,searchUsdPerCall:0.01};
const form={origin:'PRIVATE ORIGIN',destination:'PRIVATE BASE',startDate:'2027-06-01',endDate:'2027-06-04',
 travelers:{adults:2,children:0},planning:{zone:'Europe/Madrid'},travelerScenario:{returnCity:'PRIVATE ORIGIN'},
 fixedAppointments:[{date:'2027-06-01',title:'PRIVATE FIXED',place:'PRIVATE MUSEUM',start:600,duration:60}]};
const contents=dir=>Object.fromEntries(readdirSync(dir).filter(name=>!name.endsWith('-shm')).sort((a,b)=>a.localeCompare(b)).map(name=>[name,readFileSync(join(dir,name))]));
function multiCity(answer){
 const base=answer.stops[0],second={...base,city:'PRIVATE SECOND',arrivalDate:'2027-06-03',departureDate:'2027-06-03'};
 const third={...base,city:'PRIVATE THIRD',arrivalDate:'2027-06-04'};
 base.departureDate='2027-06-02';answer.stops.push(second,third);
 const connection={...structuredClone(answer.outbound),from:{city:base.city,country:null,zone:base.zone},
  to:{city:second.city,country:null,zone:second.zone}};
 const onward={...structuredClone(connection),from:connection.to,to:{city:third.city,country:null,zone:third.zone},alternatives:[]};
 answer.intercity=[connection,onward];
 answer.return.from=onward.to;
 // This conflict comes AFTER a selectable option; an early-return exercise
 // will never observe it. The true fixed appointment remains in the draft.
 answer.outbound.alternatives.push({...structuredClone(answer.outbound.alternatives[0]),
  departure:'2027-06-01T09:00:00+02:00',arrival:'2027-06-01T10:30:00+02:00'});
 const first=answer.lodging[0],next={...structuredClone(first),city:second.city,checkIn:'2027-06-03'};
 first.checkOut='2027-06-03';answer.lodging.push(next);
 for(const day of answer.days.slice(2)){
  day.city=day.date===second.arrivalDate?second.city:third.city;
  if(day.overnightCity)day.overnightCity=day.city;
  for(const entry of day.schedule)if(entry.place)entry.place.city=day.city;
 }
}
async function setup(t){
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'native-full-options-')));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const now=Date.now(),grant={grantId:randomUUID(),scope:'operator_test',storageDirectory:directory,ownerId:owner,
  decisionRef:model,model,approvedAt:now-1000,expiresAt:now+3600000,maxRequests:1,
  perRequestMicros:10000000,totalMicros:10000000,inputTokenAllowance:500000,timeoutMs:900000,
  requestFingerprints:null,ratesFingerprint:jsonHash(rates)};
 let calls=0,requestId;
 const access=openGeneralOperatorAccess(directory,{testOnly:true,model,grant,travelerAnswer:true,
  env:{RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})},testTransport:async(body,callbacks)=>{
   calls++;
   const raw=syntheticTravelerAnswer(body),part=raw.output[0].content[0],answer=JSON.parse(part.text);
   multiCity(answer);part.text=JSON.stringify(answer);
   callbacks.onRawResponse(Buffer.from(JSON.stringify(raw,null,2)),{httpStatus:200,providerRequestId:null});
   return raw;
  }});
 try{
  const api=access.forOwner(owner),session=api.createSession();requestId=session.requestId;
  const input={...form,requestId},preview=api.preview(input);
  api.finalize(input,preview.binding);
  assert.equal((await api.run(requestId,preview.binding)).status,'completed');
 }finally{access.close()}
 const [claim]=readGeneralOperatorStore(directory,owner,{testOnly:true,requestIds:[requestId]}).claims;
 return {directory,requestId,sha256:claim.original.sha256,calls:()=>calls};
}
test('full option replay checks every travel and lodging group, including later conflicting alternatives',async t=>{
 const f=await setup(t),before=contents(f.directory),network=t.mock.method(globalThis,'fetch',()=>{throw new Error('network forbidden')});
 const proof=await replayNativeTravelerArchive(f.directory,owner,f.requestId,f.sha256,{testOnly:true,fullOptions:true});
 assert.equal(proof.optionMode,'all_groups_sequential');
 assert.deepEqual(proof.travel.groups.map(({type,candidates,eligible,blocked,status})=>[type,candidates,eligible,blocked,status]),[
  ['outbound',2,1,1,'saved'],['intercity',1,1,0,'saved'],['intercity',0,0,0,'no_candidate'],['return',1,1,0,'saved']
 ]);
 assert.deepEqual(proof.lodging.groups.map(({type,candidates,eligible,blocked,status})=>[type,candidates,eligible,blocked,status]),[
  ['lodging',1,1,0,'saved'],['lodging',1,1,0,'saved']
 ]);
 assert.deepEqual(proof.travel.groups[0].refusals,{REFERENCE_EDIT_WINDOW_CONFLICT:1});
 assert.equal(proof.travel.candidates,4);assert.equal(proof.travel.eligible,3);assert.equal(proof.travel.blocked,1);
 assert.equal(proof.appointments.rejected,1);assert.equal(proof.appointments.structuralRejected,1);
 assert.equal(proof.exactReplays,7);
 assert.equal(proof.finalRevision,proof.initialRevision+proof.exactReplays);
 assert.equal(proof.reopened,true);assert.equal(proof.archiveUnchanged,true);assert.equal(proof.sourceUnchanged,true);
 assert.equal(proof.claimLedgerUnchanged,true);assert.equal(proof.networkRequests,0);
 assert.equal(f.calls(),1);assert.equal(network.mock.callCount(),0);assert.deepEqual(contents(f.directory),before);
 assert.doesNotMatch(JSON.stringify(proof),/PRIVATE|private-full-owner|2027-06|[a-f0-9]{64}/);
 const batch=await replayAllNativeTravelerArchives(f.directory,owner,{testOnly:true,fullOptions:true});
 assert.equal(batch.status,'passed');assert.deepEqual(batch.counts,{total:1,passed:1,skipped:0,failed:0});
 assert.deepEqual(batch.results[0].proof,proof);assert.deepEqual(contents(f.directory),before);
 assert.equal(network.mock.callCount(),0);assert.equal(f.calls(),1);
});
