import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createGeneralOperatorWebServer} from '../server/reference-general-rehearsal-web.mjs';
import {syntheticTravelerAnswer} from '../scripts/research-general-traveler-answer-fixture.mjs';
import {jsonHash} from '../server/reference-general-rehearsal-record.mjs';
import reader from '../mobile/ui/traveler-answer.cjs';

const model='synthetic-only',owner='owner',now=Date.now();
const rates={inputUsdPerMillion:1,cachedUsdPerMillion:0.1,outputUsdPerMillion:2,searchUsdPerCall:0.01};
const env={RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})};
const form={origin:'Riyadh',originCountry:'Saudi Arabia',destination:'Madrid',startDate:'2027-05-04',endDate:'2027-05-05',
 travelers:{adults:1,children:0},planning:{zone:'Europe/Madrid'},
 fixedAppointments:[{date:'2027-05-05',title:'Fixed museum',place:'Museum',start:600,duration:60}],
 travelerScenario:{arrival:{earliest:'2027-05-04T08:00:00+02:00',latest:'2027-05-04T10:00:00+02:00'},returnCity:'Riyadh'}};
const windowFinding=items=>items.some(f=>f.code==='SELECTED_TRAVEL_WINDOW_REVIEW'&&f.id==='outbound');
function exerciseResponse(body){
 const response=syntheticTravelerAnswer(body),part=response.output[0].content[0],answer=JSON.parse(part.text);
 const segment=answer.outbound;
 Object.assign(segment.recommended,{departure:'2027-05-04T04:00+03:00',arrival:'2027-05-04T10:05+02:00'});
 Object.assign(segment.alternatives[0],{departure:'2027-05-04T03:00+03:00',arrival:'2027-05-04T09:00+02:00'});
 segment.alternatives.push({...segment.recommended,carrier:'Unsuitable alternative',arrival:'2027-05-04T10:30+02:00'});
 part.text=JSON.stringify(answer);
 return response;
}
test('a model recommendation outside the window remains a visible saveable draft; a valid alternative resolves it',async t=>{
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-window-save-')));let calls=0,response;
 const grant={grantId:randomUUID(),scope:'operator_test',storageDirectory:directory,ownerId:owner,decisionRef:'synthetic-only',model,
  approvedAt:now-10000,expiresAt:now+3600000,maxRequests:1,perRequestMicros:10000000,totalMicros:10000000,
  inputTokenAllowance:500000,timeoutMs:900000,requestFingerprints:null,ratesFingerprint:jsonHash(rates)};
 const host=createGeneralOperatorWebServer({directory,testOnly:true,model,env,grant,owners:[owner],travelerAnswer:true,
  testTransport:async(body,callbacks)=>{calls++;response=exerciseResponse(body);
   callbacks.onRawResponse(Buffer.from(JSON.stringify(response,null,2)),{httpStatus:200,providerRequestId:null});return response;}});
 t.after(async()=>{await host.close();rmSync(directory,{recursive:true,force:true})});
 const base=await host.listen(),token=host.accounts[0].token;
 async function call(path,body,expected=200){
  const res=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
   ...(body===undefined?{}:{body:JSON.stringify(body)})});
  const data=await res.json();assert.equal(res.status,expected,JSON.stringify(data));return data;
 }
 const session=await call('/general/sessions',{},201),input={...form,requestId:session.requestId};
 const preview=await call('/general/preview',{input});
 const finalized=await call('/general/finalize',{input,binding:preview.binding});
 const command={requestId:session.requestId,binding:finalized.binding};
 await call('/general/run',command);
 const path='/general/sessions/'+session.requestId+'/result';
 const result=await call(path),draft=result.travelerAnswer;
 assert.equal(reader.canSave(draft),true);
 assert.ok(windowFinding(draft.review.unresolved));
 assert.ok(!windowFinding(draft.review.conflicts));
 const saved=await call('/general/trips',{...command,intent:'draft'});
 const choose={tripId:saved.trip.id,baseRevision:2,kind:'select_travel',targetId:'outbound',optionId:'outbound-alternative-1'};
 await call('/general/trips/edit-preview',{...choose,optionId:'outbound-alternative-2'},409);
 const selected=await call('/general/trips/edit-preview',choose);
 await call('/general/trips/edit-approve',{command:choose,previewFingerprint:selected.previewFingerprint});
 const trip=await call('/general/trips/'+saved.trip.id);
 assert.equal(trip.view.outbound.selectedOptionId,'outbound-alternative-1');
 assert.ok(!windowFinding(trip.review.conflicts));
 assert.ok(!windowFinding(trip.review.unresolved));
 const fixed=trip.view.days[1].schedule.find(e=>e.title==='Fixed museum');
 assert.equal(fixed.start,'10:00');assert.equal(fixed.end,'11:00');
 assert.deepEqual((await call(path)).response,response);
 assert.equal(calls,1);
});
