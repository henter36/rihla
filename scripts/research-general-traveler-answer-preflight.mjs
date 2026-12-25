#!/usr/bin/env node
// A read-only report for a new arbitrary traveler request. The input file
// contains the same form fields as the private web host, without a session ID.
// No credential, grant creation, DB, provider, or dispatch.
import {readFileSync} from 'node:fs';
import {openAIRate} from '../server/provider-meter.mjs';
import {prepareTravelerAnswerRequest} from '../server/reference-general-operator-budget.mjs';

try{
 const [path,...rest]=process.argv.slice(2),model=process.env.RIHLA_PLAN_MODEL;
 const inputTokenAllowance=Number(process.env.RIHLA_GENERAL_INPUT_TOKEN_ALLOWANCE);
 if(!path||rest.length||!model||!Number.isSafeInteger(inputTokenAllowance)||inputTokenAllowance<=0)throw new Error('GENERAL_OPERATOR_PREFLIGHT_INVALID');
 const input=JSON.parse(readFileSync(path,'utf8'));
 const report=prepareTravelerAnswerRequest(input,{model,rates:openAIRate(process.env,model),inputTokenAllowance});
 console.log(JSON.stringify(report,null,2));
 if(report.estimate===null)process.exitCode=1;
}catch{
 console.error('GENERAL_OPERATOR_PREFLIGHT_INVALID');
 process.exitCode=1;
}
