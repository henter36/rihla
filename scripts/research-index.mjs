import {readFileSync} from 'node:fs';
import {policyTemplate,openPublicIndex,indexPath} from '../server/public-index.mjs';
try{
 const [flag,...args]=process.argv.slice(2);
 if(flag==='--policy-template'&&!args.length)console.log(JSON.stringify(policyTemplate(),null,2));
 else{
  if(!['--import','--lookup','--purge'].includes(flag)||args.length!==(flag==='--import'?2:flag==='--purge'?1:4))throw Error('BAD_INPUT');
  const read=f=>JSON.parse(readFileSync(f,'utf8')),db=openPublicIndex(indexPath(),read(args[0]));
  try{
   const result=flag==='--import'?db.importBatch(read(args[1])):flag==='--purge'?db.purge():db.lookup(args[1],{startDate:args[2],endDate:args[3]});
   console.log(JSON.stringify(result,null,2));
  }finally{db.close()}
 }
}catch(e){console.error(typeof e.code==='string'&&/^[A-Z_]{1,60}$/.test(e.code)?e.code:'INDEX_FAILED');process.exitCode=1}
