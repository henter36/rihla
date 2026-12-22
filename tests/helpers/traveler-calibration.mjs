// Isolated run of the operator path. No caller-provided credentials, paths,
// provider, transport, approvals or persisted artifacts from another case.
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createWholeReferenceOperatorServer,syntheticPlan} from '../../server/reference-whole-device-fixture.mjs';
import {CALIBRATION_RUN,REHEARSAL} from '../../server/reference-whole-pilot-selection.mjs';
import {wholeReferencePilotCase} from '../../server/reference-whole-pilot-report.mjs';
import {referenceWholeInput} from '../../server/reference-whole-input.mjs';
import {openUsageLedger} from '../../server/provider-usage.mjs';

function response(input){
 const [appointment]=referenceWholeInput(input).ownedAppointments;
 const claims=syntheticPlan(appointment);
 const fixed=claims.days[1].visits[1];
 fixed.place.name=appointment.place;
 // These two public four-day examples share day numbers and local offsets.
 const text=JSON.stringify(claims).replaceAll('2026-12-','2027-01-');
 return {status:'completed',model:'gpt-6.2-sol',output:[{type:'message',content:[{type:'output_text',text}]}]};
}
export function createTravelerCalibration(){
 const dir=mkdtempSync(join(tmpdir(),'rihla-cal03-'));
 let calls=0,ledger;
 const transport=async(url,options)=>{
  if(++calls!==1||url!=='https://api.openai.com/v1/responses'||options.method!=='POST'||
     JSON.parse(options.body).model!==env.RIHLA_PLAN_MODEL)throw new Error('Unexpected rehearsal request');
  return {ok:true,json:async()=>response(input)};
 };
 const env={[REHEARSAL]:transport,RIHLA_WHOLE_PILOT_RUN:CALIBRATION_RUN,
  RIHLA_REFERENCE_PILOT:'1',RIHLA_PLAN_MODEL:'gpt-6.2-sol',OPENAI_API_KEY:'synthetic-only',
  RIHLA_OPENAI_DAILY_LIMIT:'1',RIHLA_REFERENCE_PILOT_DIR:dir,RIHLA_USAGE_DB:join(dir,'usage.sqlite')};
 const {input}=wholeReferencePilotCase(env);
 function cleanup(){
  try{ledger?.close()}finally{rmSync(dir,{recursive:true,force:true})}
 }
 try{
  ledger=openUsageLedger(env.RIHLA_USAGE_DB);
  const server=createWholeReferenceOperatorServer({env,ledger,fetcher:transport});
  return {...server,input,generationCalls:()=>calls,
   async close(){try{await server.close()}finally{cleanup()}}};
 }catch(error){cleanup();throw error}
}
