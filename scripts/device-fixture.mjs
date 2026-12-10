import {readFileSync} from 'node:fs';
import {networkInterfaces} from 'node:os';
import {createFixtureServer,privateIPv4} from '../server/device-fixture.mjs';
try{
 const argv=process.argv.slice(2),options=new Set();
 while(['--booking-changes','--return-plan'].includes(argv[0]))options.add(argv.shift());
 const bookingChanges=options.has('--booking-changes'),returnPlanPreview=options.has('--return-plan');
 const [flag,...args]=argv;
 if(flag==='--addresses'&&!args.length){
  for(const [name,rows] of Object.entries(networkInterfaces()))for(const row of rows??[])if(row.family==='IPv4'&&!row.internal&&privateIPv4(row.address))console.log(name+': '+row.address);
 }else{
  if(flag!==undefined&&(flag!=='--lan-tls'||args.length!==3))throw new Error('Usage: npm run device:fixture -- [--booking-changes] [--return-plan] [--addresses | --lan-tls PRIVATE_IP CERT.pem KEY.pem]');
  const host=flag?args[0]:'127.0.0.1';
  if(flag&&!Object.values(networkInterfaces()).flat().some(x=>x?.address===host&&!x.internal))throw Error('Address must belong to this computer');
  const tls=flag?{cert:readFileSync(args[1]),key:readFileSync(args[2])}:undefined;
  const f=createFixtureServer({host,tls,bookingChanges,returnPlanPreview});
  f.server.on('error',e=>{console.error('Fixture failed: '+(e.code??'LISTEN_ERROR'));process.exitCode=1});
  f.server.listen(8788,host,()=>{
   console.log('RIHLA SYNTHETIC FIXTURE — no real providers or data');
   if(returnPlanPreview)console.log('Synthetic return trip enabled: اختبار العودة. No real providers or tickets.');
   if(bookingChanges)console.log('Synthetic booking confirmation changes enabled; never enter actual booking details.');
   console.log((f.secure?'https':'http')+'://'+host+':8788');
   console.log('Temporary fixture token (enter manually): '+f.token);
   console.log('Keep this terminal open. Ctrl-C discards the fixture database.');
  });
  for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>{f.server.close();f.server.closeAllConnections?.()});
 }
}catch(e){console.error(e.code??e.message);process.exitCode=1}
