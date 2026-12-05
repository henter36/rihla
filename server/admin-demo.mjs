// Local synthetic demo only. Run: node server/admin-demo.mjs
import {once} from 'node:events';
import {createAdminFixture} from './admin-fixture.mjs';
const started=performance.now();
const fixture=createAdminFixture({clock:()=>Date.parse('2027-01-03T12:00:00Z')+Math.floor(performance.now()-started)});
fixture.server.listen(0,'127.0.0.1');await once(fixture.server,'listening');
const base='http://127.0.0.1:'+fixture.server.address().port;
async function seed(name,path,data){
 const response=await fetch(base+path,{method:'POST',headers:{Authorization:'Bearer '+fixture.accounts[name].token,'Content-Type':'application/json'},body:JSON.stringify(data)});
 if(response.status!==201)throw Error('ADMIN_FIXTURE_SEED_FAILED');
}
try{
 await seed('combined','/library/drafts',fixture.batch('pending-visit'));
 await seed('owner','/support/cases',{tripId:fixture.accounts.owner.tripId,category:'route'});
 console.log('Synthetic admin console: '+base+'/console/');
 console.log('Combined local session: '+fixture.accounts.combined.token);
 console.log('Independent library approver: '+fixture.accounts.approver.token);
 console.log('Ctrl+C to remove synthetic files.');
}catch(e){fixture.server.close();throw e}
for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>fixture.server.close());
