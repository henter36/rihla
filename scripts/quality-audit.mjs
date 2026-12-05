// Local operator import only. Synthetic data until privacy and production auth are approved.
// Usage: node scripts/quality-audit.mjs /absolute/audit.json /absolute/quality.sqlite
import {readFileSync,statSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {openQualityLedger} from '../server/quality-ledger.mjs';
const [input,path,...extra]=process.argv.slice(2);
if(!input||!path||extra.length||!isAbsolute(input)||!isAbsolute(path)||statSync(input).size>1048576){
 throw Error('QUALITY_AUDIT_IMPORT_INVALID');
}
const samples=JSON.parse(readFileSync(input,'utf8'));
if(!Array.isArray(samples)||samples.length>1000){throw Error('QUALITY_AUDIT_IMPORT_INVALID')}
const ledger=openQualityLedger(path);
let inserted=0,duplicates=0;
try{
 for(const sample of samples){
  if(ledger.record(sample).inserted){inserted++}else{duplicates++}
 }
 console.log(JSON.stringify({inserted,duplicates}));
}finally{ledger.close()}
