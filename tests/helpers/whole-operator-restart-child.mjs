// Forked local test process only. No live credentials or fetcher.
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {openUsageLedger} from '../../server/provider-usage.mjs';
import {createWholeReferenceOperatorServer} from '../../server/reference-whole-device-fixture.mjs';
import {rawPlan} from './reference-whole-model-fixture.mjs';

const config={RIHLA_REFERENCE_PILOT:'1',RIHLA_PLAN_MODEL:'sample-model',OPENAI_API_KEY:'synthetic-only',
 RIHLA_OPENAI_DAILY_LIMIT:'2',RIHLA_REFERENCE_PILOT_DIR:process.env.TEST_PILOT_DIR,
 RIHLA_USAGE_DB:process.env.TEST_USAGE_DB,RIHLA_REFERENCE_PILOT_DURABLE_TRIPS:'1'};
if(process.env.TEST_NO_PROVIDER==='1'){config.OPENAI_API_KEY='';config.RIHLA_REFERENCE_PILOT='0'}
const ledger=openUsageLedger(config.RIHLA_USAGE_DB);
const host=createWholeReferenceOperatorServer({env:config,ledger,clock:()=>Number(process.env.TEST_CLOCK),
 fetcher:async()=>{
  if(process.env.TEST_NO_PROVIDER==='1')throw new Error('unexpected dispatch');
  if(process.env.TEST_HOLD_RESPONSE==='1'){
   writeFileSync(join(config.RIHLA_REFERENCE_PILOT_DIR,'synthetic-dispatch-entered'),'1',{flag:'wx'});
   return new Promise(()=>{});
  }
  const value=rawPlan(),day=value.days[1];
  // Give the flexible visit one hour of slack; only the public sample.
  day.visits[0].durationMinutes=180;
  Object.assign(day.legs[1],{departAt:'2026-12-23T13:00:00+01:00',arriveAt:'2026-12-23T14:00:00+01:00'});
  return {ok:true,json:async()=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]})};
 }});
process.send({base:await host.listen(),owner:host.accounts[0]});
process.once('message',async message=>{
 if(message!=='close')return;
 await host.close();ledger.close();process.disconnect();
});
