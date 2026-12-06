import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHmac} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';
import {openSessions} from '../server/account-sessions.mjs';
import {createSyntheticMailIntake} from '../server/booking-mail-intake.mjs';
import {assertSchema} from './contract-response-check.mjs';

const now=Date.parse('2027-01-01'),domain='mail.rihla.invalid';
const text='Reservation at Hotel Sol in Madrid, check-in 2027-01-15 and check-out 2027-01-19. Private guest.';
const row={kind:'lodging',title:'Hotel Sol',city:'Madrid',country:'Spain',startDate:'2027-01-15',endDate:'2027-01-19',startTime:null,endTime:null,from:null,to:null,travelers:null,evidence:text};
const env={RIHLA_BOOKING_MAIL_MODEL_ENABLED:'true',OPENAI_MODEL:'fake-model',OPENAI_API_KEY:'fake-key'};
const response=rows=>({ok:true,json:async()=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({bookings:rows})}]}]})});
function setup(t,options){
 const root=mkdtempSync(join(tmpdir(),'rihla-model-inbox-')),path=join(root,'db.sqlite'),handles=[];
 t.after(()=>{for(const h of handles.toReversed()){h.close()}rmSync(root,{recursive:true,force:true})});
 const sessions=openSessions(path,{clock:()=>now});handles.push(sessions);sessions.provision('owner_A');sessions.provision('owner_B');
 const a=openOwnedStore(path,{ownerId:'owner_A',clock:()=>now}),b=openOwnedStore(path,{ownerId:'owner_B',clock:()=>now});handles.push(a,b);
 const alias=a.issueBookingMailAlias(null,domain),other=b.issueBookingMailAlias(null,domain),db=new DatabaseSync(path);handles.push(db);
 const signingKey=Buffer.alloc(32,1),dedupKey=Buffer.alloc(32,2);
 const intake=createSyntheticMailIntake(db,{domain,signingKey,dedupKey,clock:()=>now,modelOptions:options});handles.push(intake);
 const payload={recipient:alias.address,deliveryId:'msg-1',issuerKey:'synthetic-sender',senderVerified:true,html:'No markup',text};
 function send(overrides={}){
  const raw=Buffer.from(JSON.stringify({...payload,...overrides}));
  const signature=createHmac('sha256',signingKey).update('rihla-forward-v1\0'+String(now)+'\0').update(raw).digest('hex');
  return intake.receiveWithModel(raw,{timestamp:now,signature});
 }
 return {a,b,db,intake,send,other};
}
test('signed fallback persists preview once and suppresses concurrent delivery replays',async t=>{
 let calls=0,release;
 const pending=new Promise(resolve=>{release=resolve});
 const f=setup(t,{env,canProcess:id=>id==='owner_A',fetcher:async()=>{calls++;await pending;return response([row])}});
 const first=f.send();
 assert.equal(f.a.listBookingInboxItems()[0].status,'unparsed');
 assert.deepEqual(await f.send(),{added:0,duplicate:true,model:'skipped'});
 release();
 assert.deepEqual(await first,{added:1,duplicate:false,model:'extracted'});
 assert.equal(calls,1);
 const item=f.a.listBookingInboxItems()[0];
 assert.equal(item.extracted.method,'model_extraction');assert.equal(item.reportedState,'unknown');
 assert.equal(item.status,'pending_link');assertSchema('BookingInbox',{address:null,verifiedSenders:0,status:'not_configured',items:[item]});
 assert.deepEqual(f.b.listBookingInboxItems(),[]);
 assert.ok(!JSON.stringify(f.db.prepare('SELECT * FROM owned_booking_inbox').all()).includes('Private guest'));
});
test('no consent for another owner and valid structured markup skip model',async t=>{
 let calls=0;
 const f=setup(t,{env,canProcess:id=>id==='owner_A',fetcher:async()=>{calls++;return response([row])}});
 assert.equal((await f.send({recipient:f.other.address})).model,'skipped');
 const hotel={'@context':'https://schema.org','@type':'LodgingReservation',reservationFor:{'@type':'Hotel',name:'Hotel Sol',address:{addressLocality:'Madrid'}},checkinTime:'2027-01-15',checkoutTime:'2027-01-19'};
 const html='<script type="application/ld+json">'+JSON.stringify(hotel)+'</script>';
 assert.equal((await f.send({html})).model,'skipped');
 assert.equal(calls,0);
});
test('revoked consent during model processing leaves unparsed review only',async t=>{
 let consent=true;
 const f=setup(t,{env,canProcess:()=>consent,fetcher:async()=>{consent=false;return response([row])}});
 assert.equal((await f.send()).model,'discarded');
 assert.equal(f.a.listBookingInboxItems()[0].status,'unparsed');
});
test('provider failure retains one unparsed item and never automatically retries',async t=>{
 let calls=0;
 const f=setup(t,{env,canProcess:()=>true,fetcher:async()=>{calls++;throw Error('failure')}});
 assert.equal((await f.send()).model,'unavailable');
 assert.equal((await f.send()).model,'skipped');
 assert.equal(f.a.listBookingInboxItems()[0].status,'unparsed');assert.equal(calls,1);
});
test('multiple model previews stay isolated; the first placeholder is replaced',async t=>{
 const f=setup(t,{env,canProcess:()=>true,fetcher:async()=>response([row,{...row,title:'Second hotel'}])});
 assert.equal((await f.send()).added,2);
 assert.equal(f.a.listBookingInboxItems().length,2);
 assert.ok(f.a.listBookingInboxItems().every(x=>x.status==='pending_link'));
 assert.deepEqual(f.b.listBookingInboxItems(),[]);
});
