// Isolated run of the operator path. No caller-provided credentials, paths,
// provider, transport, approvals or persisted artifacts from another case.
import {lstatSync,readFileSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {homedir,tmpdir} from 'node:os';
import {createWholeReferenceOperatorServer,syntheticPlan} from '../../server/reference-whole-device-fixture.mjs';
import {CALIBRATION_RUN,REHEARSAL} from '../../server/reference-whole-pilot-selection.mjs';
import {wholeReferencePilotCase} from '../../server/reference-whole-pilot-report.mjs';
import {referenceWholeInput} from '../../server/reference-whole-input.mjs';
import {wholePilotPreflight} from '../../server/reference-whole-pilot-runner.mjs';
import {readWholePilotArtifacts} from '../../server/reference-whole-pilot-artifacts.mjs';
import {replayWholeReferencePilot,auditWholeReferencePilot} from '../../server/reference-whole-pilot-replay.mjs';
import {openUsageLedger} from '../../server/provider-usage.mjs';

export function applyExcursion({journey,days}){
 const [base,away]=journey.stops,[,train,flight]=journey.travelSegments;
 base.departureDate=away.departureDate;away.departureDate=away.arrivalDate;
 flight.fromStopId=base.id;
 Object.assign(train,{departAt:null,arriveAt:null,durationMinutes:null});
 journey.travelSegments.splice(2,0,{...train,id:'train-to-madrid',fromStopId:away.id,toStopId:base.id,
  fromPlace:train.toPlace,toPlace:train.fromPlace});
 journey.lodging.pop();
 journey.lodging[0].nights.push(away.arrivalDate);
 journey.dayBindings[2].lodgingGroupId=journey.lodging[0].id;
 journey.dayBindings[3].stopId=base.id;
 days[3].city=base.city;
 const first=days[0].legs[0],hotel=journey.lodging[0].chosenOptionId;
 days[0].legs.splice(1,0,{...first,id:'hotel-to-plaza',fromId:hotel,departAt:'2026-12-22T13:40:00+01:00',durationMinutes:20});
 Object.assign(first,{toId:hotel,arriveAt:'2026-12-22T13:30:00+01:00',durationMinutes:30});
}

const excursions=new Set(['excursion','hotel-gap','before-arrival','after-departure','train-order','transfer-only','ambiguous-order']);
function response(input,scenario){
 const [appointment]=referenceWholeInput(input).ownedAppointments;
 const claims=syntheticPlan(appointment);
 const fixed=claims.days[1].visits[1];
 fixed.place.name=appointment.place;
 if(excursions.has(scenario))applyExcursion(claims);
 const segments=claims.journey.travelSegments;
 if(scenario==='before-arrival'||scenario==='ambiguous-order')Object.assign(segments[0],{
  departAt:'2026-12-22T19:00:00+03:00',arriveAt:'2026-12-22T23:00:00+01:00',durationMinutes:360});
 if(scenario==='ambiguous-order'){
  const [day]=claims.days;
  day.end=day.start;
  Object.assign(day.legs[0],{id:day.visits[0].id,durationMinutes:40});
 }
 if(scenario==='after-departure')Object.assign(segments.at(-1),{
  departAt:'2026-12-25T07:00:00Z',arriveAt:null,durationMinutes:null});
 if(scenario==='transfer-only'){
  Object.assign(segments[0],{departAt:null,arriveAt:'2026-12-22T14:00:00+01:00',durationMinutes:null});
  claims.days[1].legs.splice(1,1);
 }
 if(scenario==='train-order')segments[1].durationMinutes=800;
 // The standard excursion fills the entire window after hotel arrival.
 if(scenario==='hotel-gap')claims.days[0].visits[0].durationMinutes=60;
 if(scenario==='moved')fixed.start+=30;
 if(scenario==='missing')claims.days[1].legs.splice(1,1);
 // These two public four-day examples share day numbers and local offsets.
 const text=JSON.stringify(claims).replaceAll('2026-12-','2027-01-');
 return envelope(text);
}
function envelope(text){
 return {status:'completed',model:'gpt-6.2-sol',output:[{type:'message',content:[{type:'output_text',text}]}]};
}
export const createTravelerCalibration=()=>createHost(null);
export function createLiveCalibrationTest(scenario='success'){
 if(!['success','timeout','headers','moved','missing',...excursions].includes(scenario))throw new Error('Invalid test scenario');
 return createHost(scenario);
}
// Operator-staged copy only. Never point the temporary host at either source
// file. A digest supplied separately by the operator binds the expected report.
function privatePlan(){
 const directory=join(homedir(),'.rihla-cal03-web-copy');
 const info=lstatSync(directory);
 if(!info.isDirectory()||(info.mode&0o077)!==0)throw new Error('Invalid copy directory');
 const env={RIHLA_REFERENCE_PILOT_DIR:directory,RIHLA_CAL03_WEB:CALIBRATION_RUN,
  RIHLA_WHOLE_PILOT_RUN:CALIBRATION_RUN,RIHLA_PLAN_MODEL:'gpt-6.2-sol',
  OPENAI_API_KEY:'synthetic-only',[REHEARSAL]:()=>{throw new Error('Offline only')}};
 const {claimText,reportText}=readWholePilotArtifacts(env);
 const prior=replayWholeReferencePilot(claimText,reportText,{env});
 const claim=JSON.parse(claimText),report=JSON.parse(reportText);
 if(prior.reportSha256!==process.env.RIHLA_CAL03_COPY_SHA256||prior.recordedTransport!=='configured_provider'||
    prior.result!=='review_needed'||prior.recordedModel!==env.RIHLA_PLAN_MODEL||
    typeof claim.approvalRef!=='string'||!claim.approvalRef||claim.approvalRef!==report.approvalRef){
  throw new Error('Unexpected source');
 }
 const audit=auditWholeReferencePilot(claimText,reportText,{env});
 if(audit.currentResult!=='conditional_draft'||audit.issues.length||audit.pending.length!==2||
    !audit.pending.every(item=>item.code==='WHOLE_TRANSPORT_TIMING_UNKNOWN'))throw new Error('Unexpected projection');
 return JSON.stringify(report.claims);
}
export function createPrivateCalibrationTest(){
 try{return createHost('private-copy',privatePlan())}
 catch{throw new Error('CAL03_COPY_REJECTED')}
}
function createHost(scenario,copy){
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'rihla-cal03-')));
 let calls=0,ledger;
 const transport=async(url,options)=>{
  if(++calls!==1||url!=='https://api.openai.com/v1/responses'||options.method!=='POST'||
     JSON.parse(options.body).model!==env.RIHLA_PLAN_MODEL)throw new Error('Unexpected rehearsal request');
  if(scenario==='headers')throw new TypeError('test timeout',{cause:{code:'UND_ERR_HEADERS_TIMEOUT'}});
  if(scenario==='timeout'){
   await new Promise(resolve=>setTimeout(resolve,25));
   options.signal.throwIfAborted();
  }
  return {ok:true,json:async()=>scenario==='private-copy'?envelope(copy):response(input,scenario)};
 };
 const env={[REHEARSAL]:transport,RIHLA_WHOLE_PILOT_RUN:CALIBRATION_RUN,
  RIHLA_REFERENCE_PILOT:'1',RIHLA_PLAN_MODEL:'gpt-6.2-sol',OPENAI_API_KEY:'synthetic-only',
  RIHLA_OPENAI_DAILY_LIMIT:'1',RIHLA_REFERENCE_PILOT_DIR:dir,RIHLA_USAGE_DB:join(dir,'usage.sqlite')};
 if(scenario){
  transport.simulateTimeout=scenario==='timeout';
  Object.assign(env,{RIHLA_CAL03_WEB:CALIBRATION_RUN,RIHLA_REFERENCE_PILOT_DURABLE_TRIPS:'1',
   RIHLA_USAGE_DB:join(dir,'CAL03.usage.sqlite')});
 }
 const {input}=wholeReferencePilotCase(env);
 function cleanup(){
  try{ledger?.close()}finally{rmSync(dir,{recursive:true,force:true})}
 }
 try{
  if(scenario){
   const {requestFingerprint,plan}=wholePilotPreflight(env),approvedAt=Date.now();
   writeFileSync(join(dir,CALIBRATION_RUN+'.test.json'),JSON.stringify({
    version:1,scope:'cal03_injected_test',runId:CALIBRATION_RUN,requestId:input.requestId,
    model:plan.model,requestFingerprint,timeoutMs:plan.settings.timeoutMs,attempts:1,
    usageDatabase:env.RIHLA_USAGE_DB,approvedAt,expiresAt:approvedAt+1800000,decisionRef:'test'
   }),{flag:'wx',mode:0o600});
  }
  ledger=openUsageLedger(env.RIHLA_USAGE_DB);
  const launch=expireDraft=>createWholeReferenceOperatorServer({env,ledger,fetcher:transport,
   clock:expireDraft?()=>Date.now()+365*86400000:Date.now});
  let server=launch();
  function expose(){return {...server,input,generationCalls:()=>calls,
   async restart({expired=false,listen=true,expireDraft=false}={}){
    await server.close();
    if(expired){
     const path=join(dir,CALIBRATION_RUN+'.test.json');
     const receipt=JSON.parse(readFileSync(path,'utf8'));
     const expiresAt=Date.now()-1;
     writeFileSync(path,JSON.stringify({...receipt,approvedAt:expiresAt-1000,expiresAt}));
    }
    server=launch(expireDraft);
    if(!listen)return expose();
    return {base:await server.listen(),owner:server.accounts[0]};
   },
   async close(){try{await server.close()}finally{cleanup()}}};}
  return expose();
 }catch(error){cleanup();throw error}
}
