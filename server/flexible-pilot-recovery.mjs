// Read-only public pilot recovery. Never dispatch, never approve a trip.
// The fixed operator directory is the trust boundary, not a browser path.
// A partial/missing report is not proof of provider failure or free retry.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {flexiblePilotDirectory} from './flexible-pilot-runner.mjs';
import {flexiblePilotBudgetQuote,flexiblePilotRequestPlan} from './flexible-pilot-admission.mjs';
import {approvedFlexibleFixtureContext} from './flexible-plan-journey-fixture.mjs';
import {projectFlexibleModelFixture} from './flexible-plan-task-result.mjs';

const fail=code=>Object.assign(new Error(code),{code});
function read(path){
 try{
  const value=JSON.parse(readFileSync(path,'utf8'));
  if(value===null||typeof value!=='object'||Array.isArray(value)){return {invalid:true}}
  return {value};
 }
 catch(error){
  if(error.code==='ENOENT')return {missing:true};
  return {invalid:true};
 }
}
function validatedReservation(value,quote,requestId){
 if(value.caseId!==quote.caseId||value.quoteFingerprint!==quote.quoteFingerprint||
  value.requestFingerprint!==quote.requestFingerprint||value.reservedMicros!==quote.reservedMicros||
  value.status!=='reserved_no_dispatch'||value.attemptBinding?.requestId!==requestId){
  throw fail('PILOT_RECOVERY_BINDING_MISMATCH');
 }
 if(typeof value.attemptBinding.draftId!=='string'||!Number.isSafeInteger(value.approvedMicros)||
  value.approvedMicros<quote.reservedMicros){throw fail('PILOT_RECOVERY_BINDING_MISMATCH')}
}
export function readFlexiblePublicPilotOutcome({env=process.env,rateCard,request,readAuthorizedContext,testOnly=false}){
 const directory=flexiblePilotDirectory(env);
 const plan=flexiblePilotRequestPlan(env),quote=flexiblePilotBudgetQuote(env,rateCard);
 if(!isDeepStrictEqual(approvedFlexibleFixtureContext(request,readAuthorizedContext),JSON.parse(plan.body.input))||
  request.intent!=='plan'||request.tripId!==null||request.baseRevision!==null||request.draftId!==null){
  throw fail('PILOT_PUBLIC_CONTEXT_MISMATCH');
 }
 const state=status=>({status,requestId:request.requestId,outcome:null});
 const reserved=read(join(directory,plan.caseId+'.reservation.json'));
 if(reserved.missing)return null;
 if(reserved.invalid)return state('unknown_outcome');
 const receipt=reserved.value;
 validatedReservation(receipt,quote,request.requestId);
 const recorded=read(join(directory,plan.caseId+'.report.json'));
 if(recorded.missing||recorded.invalid)return state('unknown_outcome');
 const report=recorded.value;
 if(report.caseId!==plan.caseId||!isDeepStrictEqual(report.identity,plan.identity)||
  !isDeepStrictEqual(report.reservation,receipt)||report.bookingExecuted!==false||
  report.automaticRetry!==false||report.transport!==(testOnly?'injected_test':'provider')){
  throw fail('PILOT_RECOVERY_BINDING_MISMATCH');
 }
 if(report.status==='failed_or_unknown')return state('unknown_outcome');
 if(report.status!=='response_review_pending'||report.budgetObservation!=='reported_usage_within_reviewed_bound'||
  !['plan','needs_input'].includes(report.result)||report.modelClaims==null){
  return state('unavailable');
 }
 // Revalidate the structured claims, and rebind only the approved correlation
 // and reserved draft identities. Do not promote model claims to evidence.
 const response={identity:report.identity,raw:{status:'completed',output:[
  {type:'message',content:[{type:'output_text',text:JSON.stringify(report.modelClaims)}]}]}};
 const outcome=projectFlexibleModelFixture({response,request,draftId:receipt.attemptBinding.draftId,
  revision:1,observations:[],taskVersion:2});
 return {status:outcome.kind==='clarification'?'clarification':'draft_ready',
  requestId:request.requestId,outcome};
}
