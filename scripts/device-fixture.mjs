import {readFileSync} from 'node:fs';
import {networkInterfaces} from 'node:os';
import {createFixtureServer,privateIPv4} from '../server/device-fixture.mjs';
try{
 const argv=process.argv.slice(2),modelFirst=argv[0]==='--model-first',referenceReport=argv[0]==='--reference-report',unifiedV28=argv[0]==='--unified-v28';
 // --unified-v28 (#598, #622): the isolated unified host with its checked-in operator scenario.
 const dated=argv[0]==='--dated-destination';
 const unifiedScenario=unifiedV28?JSON.parse(readFileSync(new URL('../server/fixtures/unified-v28-device.json',import.meta.url),'utf8')):undefined;
 const referencePartial=argv[0]==='--reference-partial';
 const referenceModel=argv[0]==='--reference-model'||referenceReport||referencePartial;
 if(referenceReport&&argv.length<3)throw new Error('Usage: --reference-report REPORT.json EVIDENCE.json [--expect-run RUN_ID] [--lan-tls PRIVATE_IP CERT.pem KEY.pem]');
 const explicitRun=referenceReport&&argv[3]==='--expect-run';
 if(explicitRun&&!/^[A-Za-z0-9_-]{1,64}$/.test(argv[4]??''))throw new Error('Invalid --expect-run');
 const referenceReplay=referenceReport?{reportText:readFileSync(argv[1],'utf8'),evidenceText:readFileSync(argv[2],'utf8'),
  ...(explicitRun?{expectedRunId:argv[4]}:{})}:undefined;
 let offset=0;
 if(modelFirst||referenceModel||unifiedV28||dated)offset=1;
 if(referenceReport)offset=explicitRun?5:3;
 const rest=argv.slice(offset),bookingChanges=rest[0]==='--booking-changes';
 const [flag,...args]=bookingChanges?rest.slice(1):rest;
 let generationStrategy='legacy';
 if(modelFirst)generationStrategy='model_first';
 if(referenceModel)generationStrategy='reference_model';
 if(unifiedV28)generationStrategy='unified_fixture';
 if(dated)generationStrategy='dated_fixture';
 if(flag==='--addresses'&&!args.length){
  for(const [name,rows] of Object.entries(networkInterfaces()))for(const row of rows??[])if(row.family==='IPv4'&&!row.internal&&privateIPv4(row.address))console.log(name+': '+row.address);
 }else{
  if(flag!==undefined&&(flag!=='--lan-tls'||args.length!==3))throw new Error('Usage: npm run device:fixture -- [--model-first | --reference-model | --reference-partial | --reference-report REPORT.json EVIDENCE.json | --unified-v28 | --dated-destination] [--booking-changes] [--addresses | --lan-tls PRIVATE_IP CERT.pem KEY.pem]');
  const host=flag?args[0]:'127.0.0.1';
  if(flag&&!Object.values(networkInterfaces()).flat().some(x=>x!=null&&x.address===host&&!x.internal))throw new Error('Address must belong to this computer');
  const tls=flag?{cert:readFileSync(args[1]),key:readFileSync(args[2])}:undefined;
  const f=createFixtureServer({host,tls,bookingChanges,generationStrategy,referenceReplay,unifiedScenario,referencePartial});
  f.server.on('error',e=>{console.error('Fixture failed: '+(e.code??'LISTEN_ERROR'));process.exitCode=1;Promise.resolve(f.cleanup()).catch(()=>console.error('Fixture cleanup failed'))});
  f.server.listen(8788,host,()=>{
   console.log(referenceReport?'RIHLA PUBLIC REPORT REPLAY — no live providers or traveler data':'RIHLA SYNTHETIC FIXTURE — no real providers or data');
   if(modelFirst)console.log('Model-first V3 synthetic mode — no live model requests.');
   if(referenceReport)console.log('Public Madrid replay: 2026-12-22, مدريد, 09:00–19:00, walk, two adults, no fixed appointments; base must match the report.');
   if(referencePartial)console.log('Reference partial v3: approved synthetic Madrid 22–23 December 2026; fixed Royal Palace 14:30 for 90 minutes; base مبيت اصطناعي, 09:00–19:00, walk, culture, full pace (maxDailyActivities 5), two synthetic adults, no children. Use X-Rihla-Reference-Plan-Version: 3. No real data.');
   if(referenceModel&&!referenceReport&&!referencePartial)console.log('Reference synthetic smoke: مدريد التجريبية, one day, fixture-base, 09:00–19:00 or 09:00–20:00, balanced pace; optional موعد اختبار ثابت at 14:00 for 30 minutes (fixture-fixed). No actual Madrid report.');
   if(dated)console.log('Dated destination test only: Madrid and Seville, requestId 00000000-0000-4000-8000-000000000013. No provider, booking or confirmed total.');
   if(unifiedV28)console.log('Unified v28 synthetic scenario: «البداية» → مدريد وإشبيلية, الانطلاق من الرياض, بالغان وطفل واحد (عمره غير محدد), بلا تاريخين, ثم الموافقة. Any other request is refused (403). No dates, prices or bookings are confirmed.');
   if(bookingChanges)console.log('Synthetic booking confirmation changes enabled; never enter actual booking details.');
   console.log((f.secure?'https':'http')+'://'+host+':8788');
   console.log('Temporary fixture token (enter manually): '+f.token);
   console.log('Keep this terminal open. Ctrl-C discards the fixture database.');
  });
  for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>{f.server.close();f.server.closeAllConnections?.()});
 }
}catch(e){console.error(e.code??e.message);process.exitCode=1}
