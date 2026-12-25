// Temporary SQLite store; no secrets, process configuration or external transport.
import {randomUUID} from 'node:crypto';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {openGeneralOperatorAccess} from '../../server/reference-general-operator-access.mjs';
import {jsonHash} from '../../server/reference-general-rehearsal-record.mjs';
import {testOperatorResponse} from './general-synthetic-program.mjs';
import {startGeneralOperator,launchGeneralOperator} from './general-browser.mjs';

export async function checkOperator(directory,lost,missingLeg=false,cards=false){
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'rihla-owner-check-')));
 const owner=randomUUID(),model='gpt-test-only',now=Date.now();
 const rates={inputUsdPerMillion:1,cachedUsdPerMillion:0.1,outputUsdPerMillion:2,searchUsdPerCall:0.01};
 const grant={grantId:randomUUID(),scope:'operator_test',storageDirectory:dir,ownerId:owner,decisionRef:'synthetic-only',
  model,approvedAt:now-10000,expiresAt:now+3600000,maxRequests:1,perRequestMicros:10000000,totalMicros:10000000,
  inputTokenAllowance:500000,timeoutMs:900000,requestFingerprints:null,ratesFingerprint:jsonHash(rates)};
 let calls=0,access,web,raw;
 const dropped=[];
 const options={testOnly:true,model,grant,env:{RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})},
  testTransport:async body=>{
   calls++;
   raw=testOperatorResponse(body,{nextDay:process.argv.includes('--owner-launcher'),arrivalDay:lost,missingLeg,cards});
   return raw;
  }};
 async function start(requestId,dropStages){
  access=openGeneralOperatorAccess(dir,{...options,reopen:!!access});
  web=await startGeneralOperator(directory,{access,owner,requestId,testOnly:true},{dropStages});
 }
 async function stop(){
  dropped.push(...web.dropped());
  await web.close();
  access.close();
 }
 await start(undefined,lost?['finalize']:[]);
 return {
  async ownerLaunch(observe){
   const {launchOwnerGeneralWeb}=await import('../../scripts/research-general-operator-web.mjs');
   const shared=openGeneralOperatorAccess(dir,{...options,reopen:true});
   await launchOwnerGeneralWeb(shared,{owner,testOnly:true,executablePath:process.env.CHROME_BIN},{
    launch:(site,settings)=>launchGeneralOperator(site,settings,observe)
   });
  },
  get ticket(){return web.ticket},get base(){return web.base},
  executions:()=>calls,dropped:()=>[...dropped,...web.dropped()],
  async reopen(id,stages=[]){await stop();await start(id,stages)},
  async close(){try{await stop()}finally{rmSync(dir,{recursive:true,force:true})}},
  verify(id){
   const api=access.forOwner(owner),state=api.recover(id);
   assert.equal(state.receipt.scope,'single_operator_test_request');
   assert.equal(state.networkExecuted,false);
   assert.deepEqual(api.result(id).response,raw);
   assert.throws(()=>access.forOwner(randomUUID()).recover(id));
   assert.equal(calls,1);
   return state;
  }
 };
}
