// Offline quote from a locally reviewed rate card. No reservation or execution.
import {readFileSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {flexiblePilotBudgetQuote,flexiblePilotRequestPlan} from '../server/flexible-pilot-admission.mjs';
try{
 const [flag,path,...extra]=process.argv.slice(2);
 if(flag==='--request'&&path===undefined){console.log(JSON.stringify(flexiblePilotRequestPlan(process.env),null,2))}
 else if(flag==='--quote'&&!extra.length&&typeof path==='string'&&isAbsolute(path)){
  const card=JSON.parse(readFileSync(path,'utf8'));
  console.log(JSON.stringify(flexiblePilotBudgetQuote(process.env,card),null,2));
 }else{throw Object.assign(new Error('PILOT_QUOTE_ONLY'),{code:'PILOT_QUOTE_ONLY'})}
}catch(error){console.error(error.code??'PILOT_QUOTE_FAILED');process.exitCode=1}
