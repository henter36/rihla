// Read-only preflight. Even --execute is deliberately unsupported.
import {flexiblePilotPlan} from '../server/flexible-plan-pilot-report.mjs';
try{
 if(process.argv.length!==3||process.argv[2]!=='--plan'){
  throw Object.assign(new Error('PILOT_PLAN_ONLY'),{code:'PILOT_PLAN_ONLY'});
 }
 console.log(JSON.stringify(flexiblePilotPlan(process.env),null,2));
}catch(error){
 console.error(error.code??'PILOT_PLAN_FAILED');
 process.exitCode=1;
}
