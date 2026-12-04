// Synthetic, loopback-only demo. Never deploy or use real credentials.
import {once} from 'node:events';
import {createSupportFixture} from './support-fixture.mjs';
const started=performance.now();
const fixture=createSupportFixture({clock:()=>Date.parse('2027-01-01T08:00:00Z')+Math.floor(performance.now()-started)});
fixture.server.listen(0,'127.0.0.1');await once(fixture.server,'listening');
const base='http://127.0.0.1:'+fixture.server.address().port;
async function request(name,path,data){
 const r=await fetch(base+path,{method:'POST',headers:{Authorization:'Bearer '+fixture.accounts[name].token,'Content-Type':'application/json'},body:JSON.stringify(data)});
 if(!r.ok)throw Error('DEMO_SEED_FAILED');return r.json();
}
try{
 const active=await request('owner','/support/cases',{tripId:fixture.accounts.owner.tripId,category:'schedule',allowProposal:true});
 await request('dispatcher','/support/cases/'+active.id+'/assign',{staffId:fixture.accounts.staff.id});
 await request('otherOwner','/support/cases',{tripId:fixture.accounts.otherOwner.tripId,category:'route'});
 fixture.inspectOwner('owner',s=>{const t=s.get(fixture.accounts.owner.tripId),next=structuredClone(t);next.revision++;next.days[0].activities.find(a=>a.id==='a2').start=610;if(!s.save(next,t.revision))throw Error('DEMO_SEED_FAILED')});
 console.log('Synthetic support console: '+base+'/admin/');
 for(const name of ['dispatcher','staff','owner'])console.log(name+' temporary local token: '+fixture.accounts[name].token);
 console.log('Support staff ID: '+fixture.accounts.staff.id);
 console.log('Ctrl+C to close and delete synthetic files.');
}catch(e){fixture.server.close();throw e}
process.once('SIGINT',()=>fixture.server.close());
process.once('SIGTERM',()=>fixture.server.close());
