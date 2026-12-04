import {readFileSync} from 'node:fs';
import {sourceRegistryTemplate,measureSourceCoverage,validateSourceRegistry} from '../server/research-source-coverage.mjs';
try{
 const [flag,...args]=process.argv.slice(2);
 const read=p=>JSON.parse(readFileSync(p,'utf8'));
 if(flag==='--template'&&args.length===1)console.log(JSON.stringify(sourceRegistryTemplate(args[0]),null,2));
 else if(flag==='--audit'&&args.length===2&&/^[A-Za-z0-9_-]{1,64}$/.test(args[0])){
  const [scope,registryFile]=args,reg=read(registryFile);
  if(scope==='unified'){
   const saved=read('.rihla-research/enriched.json'),unified=read('.rihla-research/unified.json'),inspection=read('.rihla-research/source-inspection.json');
   if(JSON.stringify(saved.input)!==JSON.stringify(unified.input))throw Error('SOURCE_SNAPSHOT_MISMATCH');
   const reports=[unified.result.supplementReport].filter(Boolean);
   const cards=[...saved.result.cards,...(unified.result.supplementalCandidates??[])];
   console.log(JSON.stringify(measureSourceCoverage(reg,saved.input.destination,{reports,cards,inspection}),null,2));
  }else{
   const state=read('.rihla-research/journeys/'+scope+'.json');
   const {journeySourceCoverage}=await import('../server/research-source-coverage.mjs');
   console.log(JSON.stringify(journeySourceCoverage({...state,sourceRegistry:validateSourceRegistry(reg,state.input.destination)}),null,2));
  }
 }else throw Error('BAD_INPUT');
}catch(e){console.error(typeof e.code==='string'&&/^[A-Z_]{1,60}$/.test(e.code)?e.code:'SOURCE_COVERAGE_FAILED');process.exitCode=1}
