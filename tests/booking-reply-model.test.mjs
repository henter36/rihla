import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeBookingReply,validateBookingReplyOutput} from '../server/booking-reply-model.mjs';
const text='Confirmed for 3 guests on 2027-01-15 at 19:00. Total EUR 0. No payment required. No additional information needed.';
const row={outcome:'confirmed',date:'2027-01-15',minute:1140,party:3,price:{minor:0,currency:'EUR'},requiresPayment:false,extraDataRequested:false,evidence:{outcome:'Confirmed',date:'2027-01-15',minute:'19:00',party:'3 guests',price:'Total EUR 0',requiresPayment:'No payment required',extraDataRequested:'No additional information needed'}};
const env={RIHLA_BOOKING_REPLY_MODEL_ENABLED:'true',OPENAI_MODEL:'synthetic',OPENAI_API_KEY:'fake'};
const response=r=>({ok:true,json:async()=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(r)}]}]})});
test('even a complete matched reply remains an unverified review candidate',async()=>{
 let calls=0;
 const result=await analyzeBookingReply(text,{consent:true,env,fetcher:async(url,opts)=>{
  calls++;assert.equal(url,'https://api.openai.com/v1/responses');
  const body=JSON.parse(opts.body);assert.equal(body.store,false);assert.equal(body.tools,undefined);assert.equal(body.text.format.strict,true);
  return response(row);
 }});
 assert.equal(calls,1);assert.equal(result.facts.outcome,'confirmed');assert.equal(result.reviewRequired,true);
 assert.equal(result.unverifiedFields.length,7);assert.equal(result.evidenceType,'model_candidate');assert.equal(result.evidence,undefined);
});
test('missing facts remain unknown rather than inheriting terms from the original request',()=>{
 const empty=Object.fromEntries(Object.keys(row.evidence).map(k=>[k,null]));
 const result=validateBookingReplyOutput(JSON.stringify({...empty,evidence:empty}),'Thank you for your email.');
 assert.deepEqual(result.facts,empty);
});
test('reject invented evidence, invalid dates, amounts, unexpected fields and missing evidence',()=>{
 for(const change of [{date:'2027-02-30'},{minute:1440},{party:0},{price:{minor:-1,currency:'EUR'}},{action:'send'},{evidence:{...row.evidence,party:'4 guests'}},{requiresPayment:null}]){
  assert.throws(()=>validateBookingReplyOutput(JSON.stringify({...row,...change}),text),{code:'INVALID_REPLY_ANALYSIS'});
 }
});
test('disabled, missing consent and oversized input never call model',async()=>{
 let calls=0;const fetcher=async()=>{calls++;return response(row)};
 await assert.rejects(analyzeBookingReply(text,{env,fetcher}),{code:'BOOKING_REPLY_MODEL_CONSENT_REQUIRED'});
 await assert.rejects(analyzeBookingReply(text,{consent:true,env:{},fetcher}),{code:'NOT_CONFIGURED'});
 await assert.rejects(analyzeBookingReply('a'.repeat(24001),{consent:true,env,fetcher}),{code:'BAD_INPUT'});
 assert.equal(calls,0);
});
test('provider errors and refusals do not trigger paid retries',async()=>{
 let calls=0;
 await assert.rejects(analyzeBookingReply(text,{consent:true,env,fetcher:async()=>{calls++;throw Error('network')}}),{code:'REPLY_ANALYSIS_UNAVAILABLE'});
 assert.equal(calls,1);
 await assert.rejects(analyzeBookingReply(text,{consent:true,env,fetcher:async()=>({ok:true,json:async()=>({status:'completed',output:[{type:'message',content:[{type:'refusal'}]}]})})}),{code:'REPLY_ANALYSIS_REFUSED'});
});
