#!/usr/bin/env node
// Read only: prepare exact CAL09–18 request fingerprints and modeled cost.
// Never creates receipt, grant, provider credentials, ledger or network call.
import {readFileSync,readdirSync} from 'node:fs';
import {openAIRate} from '../server/provider-meter.mjs';
import {prepareGeneralOperatorBatch} from '../server/reference-general-operator-budget.mjs';

const root=new URL('../server/fixtures/general-calibration/',import.meta.url);
const model=process.env.RIHLA_PLAN_MODEL;
if(typeof model!=='string'||!model.trim())throw new Error('RIHLA_PLAN_MODEL_REQUIRED');
const allowed=Number(process.env.RIHLA_GENERAL_INPUT_TOKEN_ALLOWANCE);
const inputTokenAllowance=Number.isSafeInteger(allowed)&&allowed>0?allowed:null;
const forms=readdirSync(root).filter(name=>/^CAL-(09|1[0-8])\.json$/.test(name)).sort((a,b)=>a.localeCompare(b))
 .map(name=>JSON.parse(readFileSync(new URL(name,root),'utf8')));
if(forms.length!==10)throw new Error('GENERAL_CALIBRATION_BATCH_INCOMPLETE');
const report=prepareGeneralOperatorBatch(forms,{model,rates:openAIRate(process.env,model),inputTokenAllowance});
console.log(JSON.stringify(report,null,2));
