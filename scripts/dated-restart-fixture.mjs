// Local acceptance only. Use a dedicated private directory directly under
// the system temp folder. Keep it between restarts and remove it after testing.
import {createDatedRestartTestServer} from '../server/device-fixture.mjs';

const [mode,directory,...rest]=process.argv.slice(2);
if(!['--create','--reopen'].includes(mode)||!directory||rest.length){
 throw new Error('Usage: node scripts/dated-restart-fixture.mjs (--create | --reopen) PRIVATE_TEMP_DIRECTORY');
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
server.listen(process.send?0:8788,host,()=>{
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
});
