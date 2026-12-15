// #598 isolated public-case admission proof. No HTTP, provider dispatch or
// production database. A reviewed rate card is an operator assertion, not
// automatic verification of the provider's charging rules.
import {createHash} from 'node:crypto';
import {closeSync,fsyncSync,openSync,realpathSync,statSync,writeFileSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {flexiblePilotPlan} from './flexible-plan-pilot-report.mjs';
import {flexiblePlanTaskDefinition} from './flexible-plan-task-definition.mjs';
import {referencePlanRequestBody} from './providers.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const integer=value=>Number.isSafeInteger(value)&&value>=0;
const nonblank=value=>typeof value==='string'&&value.trim().length>0;
const MILLION=1000000n;

function checkedCard(card,model,body){
 if(card?.model!==model||card.serviceTier!=='default'||
  card.inputBoundKind!=='aggregate_billable_input_including_search'||
  !nonblank(card.billingBoundRef)||!nonblank(card.pricingRef)||
  !nonblank(card.reviewRef)||card.requestFingerprint!==digest(body)){
  throw fail('PILOT_BILLING_BOUND_REQUIRED');
 }
 const fields=['maxBillableInputTokens','maxBillableOutputTokens','maxBillableSearchCalls',
  'worstInputMicrosPerMillion','outputMicrosPerMillion','searchMicrosPerCall','additionalMicros'];
 if(fields.some(key=>!integer(card[key]))||card.maxBillableInputTokens===0||
  card.maxBillableOutputTokens<body.max_output_tokens||
  card.maxBillableSearchCalls<body.max_tool_calls){
  throw fail('PILOT_BILLING_BOUND_INVALID');
 }
 return Object.fromEntries([...fields,'model','serviceTier','inputBoundKind','billingBoundRef',
  'pricingRef','reviewRef','requestFingerprint'].map(key=>[key,card[key]]));
}
function ceilTokens(tokens,rate){
 return (BigInt(tokens)*BigInt(rate)+MILLION-1n)/MILLION;
}
function safeMicros(value){
 if(value>BigInt(Number.MAX_SAFE_INTEGER)){throw fail('PILOT_BUDGET_OVERFLOW')}
 return Number(value);
}
// Same fixed task, input and request builder as the provider. Default service
// tier explicit for pricing; no new model, tools or reduced quality settings.
export function flexiblePilotRequestPlan(env=process.env){
 const plan=flexiblePilotPlan(env);
 if(!plan.configuration.modelConfigured||plan.model!==env.RIHLA_PLAN_MODEL){
  throw fail('PILOT_MODEL_REQUIRED');
 }
 const {instructions,format}=flexiblePlanTaskDefinition(2);
 const body={...referencePlanRequestBody(plan.modelInput,{instructions,format,
  tripDays:plan.modelInput.timing.durationDays},plan.model),service_tier:'default'};
 return {caseId:plan.caseId,identity:plan.identity,body,requestFingerprint:digest(body),networkExecuted:false};
}
export function flexiblePilotBudgetQuote(env,rateCard){
 const request=flexiblePilotRequestPlan(env),body=request.body;
 const card=checkedCard(rateCard,body.model,body);
 const input=ceilTokens(card.maxBillableInputTokens,card.worstInputMicrosPerMillion);
 const output=ceilTokens(card.maxBillableOutputTokens,card.outputMicrosPerMillion);
 const search=BigInt(card.maxBillableSearchCalls)*BigInt(card.searchMicrosPerCall);
 const other=BigInt(card.additionalMicros);
 const maximum=safeMicros(input+output+search+other);
 const quote={caseId:request.caseId,identity:request.identity,requestFingerprint:request.requestFingerprint,
  card,componentsMicros:{input:safeMicros(input),output:safeMicros(output),search:safeMicros(search),other:card.additionalMicros},
  reservedMicros:maximum,assurance:'conditional_on_reviewed_provider_billing_bounds',
  providerInvoiceGuaranteed:false,dispatchEnabled:false,networkExecuted:false};
 return {...quote,quoteFingerprint:digest(quote)};
}
export function assertFlexiblePilotApproval(quote,approval){
 if(!integer(approval?.approvedMicros)||approval.approvedMicros<quote.reservedMicros||
  approval.quoteFingerprint!==quote.quoteFingerprint||!nonblank(approval.ownerRef)||
  !nonblank(approval.webReviewRef)){
  throw fail('PILOT_BUDGET_APPROVAL_REQUIRED');
 }
}
// Exclusive reservation for the public case, not a traveler job or a retry
// token. No live provider invocation exists in this module.
export function reserveFlexiblePilotBudget({env,rateCard,approval,directory,attemptBinding=null}){
 const quote=flexiblePilotBudgetQuote(env,rateCard);
 assertFlexiblePilotApproval(quote,approval);
 if(typeof directory!=='string'||!isAbsolute(directory)){throw fail('PILOT_RESERVATION_DIRECTORY_REQUIRED')}
 const dir=realpathSync(directory);
 if(!statSync(dir).isDirectory()){throw fail('PILOT_RESERVATION_DIRECTORY_REQUIRED')}
 const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
 if(attemptBinding!==null&&(!uuid(attemptBinding.requestId)||!uuid(attemptBinding.draftId))){throw fail('PILOT_ATTEMPT_BINDING_INVALID')}
 const receipt={caseId:quote.caseId,quoteFingerprint:quote.quoteFingerprint,
  requestFingerprint:quote.requestFingerprint,reservedMicros:quote.reservedMicros,
  approvedMicros:approval.approvedMicros,ownerRef:approval.ownerRef,
  webReviewRef:approval.webReviewRef,status:'reserved_no_dispatch',networkExecuted:false,
  ...(attemptBinding===null?{}:{attemptBinding:{requestId:attemptBinding.requestId,draftId:attemptBinding.draftId}})};
 // Fixed case filename across processes/restarts. A failure or an uncertain
 // outcome never releases this reservation automatically.
 const path=join(dir,quote.caseId+'.reservation.json');
 try{writeFileSync(path,JSON.stringify(receipt,null,2),{flag:'wx',mode:0o600,flush:true})}
 catch(error){if(error.code==='EEXIST'){throw fail('PILOT_ATTEMPT_ALREADY_RESERVED')}throw error}
 const fd=openSync(dir,'r');
 try{fsyncSync(fd)}finally{closeSync(fd)}
 return receipt;
}
