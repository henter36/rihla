// Dedicated local web pilot. Never started by the production server.
// Startup does not dispatch; only an authenticated request for the approved
// public case can trigger the existing one-shot runner.
import {createWholeReferenceOperatorServer} from '../server/reference-whole-device-fixture.mjs';
try{
 if(process.argv.length!==2)throw new Error('REFERENCE_WHOLE_WEB_USAGE');
 const host=createWholeReferenceOperatorServer();
 try{
  const address=await host.listen(8788);
  console.log('RIHLA WHOLE OPERATOR PILOT — public benchmark only; not proof of live search.');
  console.log(address);
  console.log('Temporary operator token (enter manually): '+host.accounts[0].token);
  console.log('Use the approved pilot directory and usage ledger; never change directories to retry.');
  console.log(host.tripStoragePersistent?'Trip storage persists for this public pilot; sessions remain temporary.':'Trip storage is temporary; the provider claim/report remain in the approved directory.');
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{
   host.close().then(()=>console.log(JSON.stringify(host.pilotEvidence()))).catch(()=>{process.exitCode=1});
  });
 }catch(error){await host.close();throw error}
}catch(error){console.error(error.code??error.message);process.exitCode=1}
