import {readFileSync} from 'node:fs';
import {networkInterfaces} from 'node:os';
import {createFixtureServer,privateIPv4} from '../server/device-fixture.mjs';
try{
 const argv=process.argv.slice(2),modelFirst=argv[0]==='--model-first',referenceReport=argv[0]==='--reference-report';
 const referenceModel=argv[0]==='--reference-model'||referenceReport;
 if(referenceReport&&argv.length<3)throw new Error('Usage: --reference-report REPORT.json EVIDENCE.json [--lan-tls PRIVATE_IP CERT.pem KEY.pem]');
 const referenceReplay=referenceReport?{reportText:readFileSync(argv[1],'utf8'),evidenceText:readFileSync(argv[2],'utf8')}:undefined;
 let offset=0;
 if(modelFirst||referenceModel)offset=1;
 if(referenceReport)offset=3;
 const rest=argv.slice(offset),bookingChanges=rest[0]==='--booking-changes';
 const [flag,...args]=bookingChanges?rest.slice(1):rest;
 let generationStrategy='legacy';
 if(modelFirst)generationStrategy='model_first';
 if(referenceModel)generationStrategy='reference_model';
 if(flag==='--addresses'&&!args.length){
  for(const [name,rows] of Object.entries(networkInterfaces()))for(const row of rows??[])if(row.family==='IPv4'&&!row.internal&&privateIPv4(row.address))console.log(name+': '+row.address);
 }else{
  if(flag!==undefined&&(flag!=='--lan-tls'||args.length!==3))throw new Error('Usage: npm run device:fixture -- [--model-first | --reference-model | --reference-report REPORT.json EVIDENCE.json] [--booking-changes] [--addresses | --lan-tls PRIVATE_IP CERT.pem KEY.pem]');
  const host=flag?args[0]:'127.0.0.1';
  if(flag&&!Object.values(networkInterfaces()).flat().some(x=>x!=null&&x.address===host&&!x.internal))throw new Error('Address must belong to this computer');
  const tls=flag?{cert:readFileSync(args[1]),key:readFileSync(args[2])}:undefined;
  const f=createFixtureServer({host,tls,bookingChanges,generationStrategy,referenceReplay});
  f.server.on('error',e=>{console.error('Fixture failed: '+(e.code??'LISTEN_ERROR'));process.exitCode=1;Promise.resolve(f.cleanup()).catch(()=>console.error('Fixture cleanup failed'))});
  f.server.listen(8788,host,()=>{
   console.log(referenceReport?'RIHLA PUBLIC REPORT REPLAY — no live providers or traveler data':'RIHLA SYNTHETIC FIXTURE — no real providers or data');
   if(modelFirst)console.log('Model-first V3 synthetic mode — no live model requests.');
   if(referenceReport)console.log('Public Madrid replay: 2026-12-22, مدريد, 09:00–19:00, walk, two adults, no fixed appointments; base must match the report.');
   if(referenceModel&&!referenceReport)console.log('Reference synthetic smoke: مدريد التجريبية, one day, fixture-base, 09:00–19:00 or 09:00–20:00, balanced pace; optional موعد اختبار ثابت at 14:00 for 30 minutes (fixture-fixed). No actual Madrid report.');
   if(bookingChanges)console.log('Synthetic booking confirmation changes enabled; never enter actual booking details.');
   console.log((f.secure?'https':'http')+'://'+host+':8788');
   console.log('Temporary fixture token (enter manually): '+f.token);
   console.log('Keep this terminal open. Ctrl-C discards the fixture database.');
  });
  for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>{f.server.close();f.server.closeAllConnections?.()});
 }
}catch(e){console.error(e.code??e.message);process.exitCode=1}
