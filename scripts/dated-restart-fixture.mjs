// Local acceptance only. Use a dedicated private directory directly under
// the system temp folder. Keep it between restarts and remove it after testing.
import {startFlexiblePilotStaticWeb} from '../server/flexible-pilot-web-static.mjs';
import {createDatedRestartTestServer} from '../server/device-fixture.mjs';

const [mode,directory,...rest]=process.argv.slice(2);
const web=rest.length===2&&rest[0]==='--web'&&rest[1];
if(!['--create','--reopen'].includes(mode)||!directory||(rest.length&&!web)){
 throw new Error('Usage: node scripts/dated-restart-fixture.mjs (--create | --reopen) PRIVATE_TEMP_DIRECTORY [--web ABSOLUTE_EXPORT_DIRECTORY]');
}
const fixture=createDatedRestartTestServer({directory,testOnly:true,reopen:mode==='--reopen'});
const {server,host,token}=fixture;
function stop(){
 server.close();
 server.closeAllConnections();
}
server.once('error',error=>{
 fixture.cleanup();
 console.error('Dated restart fixture failed',error.code);
 process.exitCode=1;
});
process.once('SIGINT',stop);
process.once('SIGTERM',stop);
if(process.send){
 process.once('disconnect',stop);
}
function ready(){
 const port=server.address().port;
 if(process.send){
  process.send({port,token});
  return;
 }
 console.log('Synthetic Madrid and Seville only. No real accounts or providers.');
 console.log('Local test server listening on %s, port %d',host,port);
 console.log('Temporary fixture token (enter manually): '+token);
 console.log('Ctrl-C keeps the test database. Restart with --reopen and the same directory.');
 console.log('Remove the private test directory when finished.');
}
const port=process.send?0:8788;
if(web){
 try{
  await startFlexiblePilotStaticWeb(fixture,web,{port});
  ready();
 }catch(error){
  fixture.cleanup();
  if(process.connected){process.disconnect()}
  throw error;
 }
}else{
 server.listen(port,host,ready);
}
