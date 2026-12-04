import {openOperations,operationsPath} from '../server/operations.mjs';
import {usageStatus} from '../server/provider-usage.mjs';
try{
 const args=process.argv.slice(2);
 if(args.length>2||args[0]!==undefined&&!/^\d{1,3}$/.test(args[0]))throw Object.assign(Error('Usage: npm run ops:status -- [hours] [traceId]'),{code:'OBS_QUERY_INVALID'});
 const db=openOperations(operationsPath(process.env));
 try{
  const report=db.summary({hours:args[0]===undefined?24:Number(args[0]),traceId:args[1]});
  let usage;try{usage=usageStatus()}catch{usage={status:'unavailable'}}
  console.log(JSON.stringify({...report,todayProviderUsage:usage},null,2));
 }finally{db.close();}
}catch(e){console.error(['OBS_QUERY_INVALID','OBS_PATH_INVALID','OBS_UNAVAILABLE'].includes(e?.code)?e.code:'OPS_STATUS_FAILED');process.exitCode=1}
