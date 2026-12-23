// Owner-side CAL-03 diagnostics. Fixed artifact names, no API client, ledger,
// approval file, raw identifiers, paths or provider text in the output.
import {homedir} from 'node:os';
import {join} from 'node:path';
import {lstatSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {readWholePilotArtifacts} from '../server/reference-whole-pilot-artifacts.mjs';
import {auditWholeReferencePilot,replayWholeReferencePilot} from '../server/reference-whole-pilot-replay.mjs';
import {CALIBRATION_RUN,REHEARSAL} from '../server/reference-whole-pilot-selection.mjs';

function requireCase(ok){
 if(!ok)throw new Error('CAL03_AUDIT_REJECTED');
}
function hotelCode({days,journey}){
 const day=days.find(d=>d.date==='2027-01-22');
 if(!day)return 'HOTEL_DAY_MISSING';
 const binding=journey.dayBindings.find(b=>b.dayId===day.id);
 const stay=journey.lodging.find(g=>g.id===binding?.lodgingGroupId);
 if(!stay?.chosenOptionId||!stay.options.some(o=>o.id===stay.chosenOptionId))return 'HOTEL_UNSELECTED';
 const [first,next]=day.legs;
 if(!next||first.toId!==next.fromId||next.toId!==day.visits[0]?.id)return 'HOTEL_LINK_UNRESOLVED';
 return first.toId===stay.chosenOptionId?'HOTEL_ID_MATCH':'HOTEL_ID_MISMATCH';
}
function codes(items){
 // Only the current validator's diagnostic constants. Keep repetitions.
 return items.map(({code})=>{
  requireCase(typeof code==='string'&&/^[A-Z][A-Z0-9_]{1,90}$/.test(code));
  return code;
 });
}
function inspectPair({claimText,reportText},env){
 const claim=JSON.parse(claimText),report=JSON.parse(reportText);
 requireCase(claim.transport==='configured_provider'&&claim.model===env.RIHLA_PLAN_MODEL);
 requireCase(typeof claim.approvalRef==='string'&&claim.approvalRef.length>0&&claim.approvalRef===report.approvalRef);
 requireCase(report.result==='review_needed');
 const prior=replayWholeReferencePilot(claimText,reportText,{env});
 requireCase(prior.result==='review_needed');
 const audit=auditWholeReferencePilot(claimText,reportText,{env});
 requireCase(audit.auditOnly&&!audit.eligibleForSave&&audit.providerCalls===0&&!audit.networkExecuted);
 requireCase(['conditional_draft','review_needed'].includes(audit.currentResult));
 return {
  historical:'REVIEW_ONLY',hotel:hotelCode(report.claims),
  current:audit.currentResult==='conditional_draft'?'CONDITIONAL_DRAFT':'REVIEW_NEEDED',
  issues:codes(audit.issues),pending:codes(audit.pending),mode:'AUDIT_ONLY_NO_SAVE'
 };
}
export function auditCal03(directory){
 requireCase(lstatSync(directory).isDirectory());
 // Use only the offline case selector. Never read the caller's model, live
 // flags or credentials. Attempted transport is a test failure.
 const env={RIHLA_REFERENCE_PILOT_DIR:directory,RIHLA_CAL03_WEB:CALIBRATION_RUN,
  RIHLA_WHOLE_PILOT_RUN:CALIBRATION_RUN,RIHLA_PLAN_MODEL:'gpt-6.2-sol',
  OPENAI_API_KEY:'synthetic-only',[REHEARSAL]:()=>{throw new Error('CAL03_OFFLINE_ONLY')}};
 const before=readWholePilotArtifacts(env);
 const summary=inspectPair(before,env);
 const after=readWholePilotArtifacts(env);
 requireCase(before.claimText===after.claimText&&before.reportText===after.reportText);
 return {...summary,files:'UNCHANGED'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  requireCase(process.argv.length===2);
  console.log(JSON.stringify(auditCal03(join(homedir(),'.rihla-cal03-20270122'))));
 }catch{
  console.error('CAL03_AUDIT_REJECTED');
  process.exitCode=1;
 }
}
