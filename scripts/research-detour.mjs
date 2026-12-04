import {readFileSync} from 'node:fs';
import {detourPlan,previewDetours} from '../server/research-detour.mjs';
try{
 const [flag,scope,day,gap,...args]=process.argv.slice(2);
 if(!['--plan','--routes'].includes(flag)||!/^[A-Za-z0-9_-]{1,64}$/.test(scope??'')||!/^\d{1,3}$/.test(gap??'')||args.length!==(flag==='--routes'?1:0))throw Object.assign(Error('Invalid arguments'),{code:'BAD_INPUT'});
 const read=p=>JSON.parse(readFileSync(p,'utf8'));
 const saved=read(scope==='unified'?'.rihla-research/unified.json':'.rihla-research/journeys/'+scope+'.json');
 console.log(JSON.stringify(flag==='--plan'?detourPlan(saved,day,Number(gap)):await previewDetours(saved,day,Number(gap),read(args[0])),null,2));
}catch(e){console.error(typeof e?.code==='string'&&/^[A-Z_]{1,70}$/.test(e.code)?e.code:'DETOUR_FAILED');process.exitCode=1}
