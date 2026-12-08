import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
import {createOwnedSessionFixture} from '../server/owned-session-fixture.mjs';
import {ingestBookingMail} from '../server/booking-inbox.mjs';
import {assertSchema} from './contract-response-check.mjs';
const now=Date.parse('2027-01-01T08:00:00Z'),domain='mail.rihla.invalid';
const trip={id:'trip',revision:1,destination:'Madrid',routes:[],days:['2027-01-15','2027-01-16','2027-01-17','2027-01-18'].map((date,i)=>({id:'d'+i,date,zone:'Europe/Madrid',start:540,end:1140,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[]}))};
const hotel={'@context':'https://schema.org','@type':'LodgingReservation',reservationNumber:'SYNTHETIC-PRIVATE',reservationStatus:'ReservationCancelled',reservationFor:{'@type':'Hotel',name:'Hotel Sol',address:{addressLocality:'Madrid'}},checkinTime:'2027-01-15',checkoutTime:'2027-01-17'};
async function setup(t,enabled){
 const f=createOwnedSessionFixture({privacyClock:()=>now,bookingAssociationPreview:enabled});
 f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 t.after(()=>new Promise(resolve=>f.server.close(resolve)));
 const [a,b]=f.accounts,base='http://127.0.0.1:'+f.server.address().port;
 const call=(owner,path,method='GET',body)=>fetch(base+path,{method,headers:{...(owner?{Authorization:'Bearer '+owner.token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
 return {f,a,b,call};
}
function seed(f,owner){
 return f.inspectOwner(owner.id,(store,path)=>{
  store.create(structuredClone(trip));
  const alias=store.issueBookingMailAlias(null,domain);
  const db=new DatabaseSync(path);
  try{
   ingestBookingMail(db,{recipient:alias.address,deliveryId:'synthetic-mail',channel:'forward',issuerKey:'synthetic',html:'<script type="application/ld+json">'+JSON.stringify(hotel)+'</script>'},{domain,key:Buffer.alloc(32,8),clock:()=>now,prepareAssociations:true});
   const item=store.listBookingInboxItems()[0];
   assert.equal(item.association.state,'auto_linked_needs_review');
   assert.throws(()=>store.readBookingReview(item.id),{status:409});
   return item.id;
  }finally{db.close()}
 });
}
test('association HTTP is absent by default even in the owner fixture',async t=>{
 const {f,a,call}=await setup(t,false),id=seed(f,a);
 assert.equal((await call(a,'/me/booking-inbox/'+id+'/association')).status,404);
});
test('real loopback HTTP reads only owner association and rejects stale or invalid unlink',async t=>{
 const {f,a,b,call}=await setup(t,true),id=seed(f,a),path='/me/booking-inbox/'+encodeURIComponent(id)+'/association',unlink=path+'/unlink';
 const response=await call(a,path);
 assert.equal(response.status,200);
 assert.equal(response.headers.get('cache-control'),'no-store');
 const link=await response.json();
 assertSchema('BookingAssociationRead',link);
 assert.deepEqual(Object.keys(link.item).toSorted((a,b)=>a.localeCompare(b)),['association','id','status']);
 assert.ok(link.item.association.issues.includes('reported_cancelled'));
 assert.equal((await call(b,path)).status,404);
 assert.equal((await call(null,path)).status,401);
 assert.equal((await call(a,path+'?ownerId='+b.id)).status,400);
 for(const invalid of ['%ZZ','%3Cx%3E','x'.repeat(129),'%20']){
  assert.equal((await call(a,'/me/booking-inbox/'+invalid+'/association')).status,400);
 }
 const input={associationRevision:link.item.association.associationRevision,reviewToken:link.reviewToken,confirm:true};
 assertSchema('BookingAssociationUnlink',input);
 assert.equal((await call(b,unlink,'POST',input)).status,404);
 assert.equal((await call(a,unlink,'POST',{...input,id})).status,400);
 assert.equal((await call(a,unlink,'POST',{...input,confirm:false})).status,400);
 assert.equal((await call(a,unlink,'POST',{...input,reviewToken:'0'.repeat(64)})).status,409);
 const before=f.inspectOwner(a.id,store=>store.get('trip'));
 f.inspectOwner(a.id,store=>assert.equal(store.save({...before,revision:2},1),true));
 assert.equal((await call(a,unlink,'POST',input)).status,409);
 const fresh=await (await call(a,path)).json();
 assert.notEqual(fresh.reviewToken,link.reviewToken);
 const updated={associationRevision:fresh.item.association.associationRevision,reviewToken:fresh.reviewToken,confirm:true};
 const receiptResponse=await call(a,unlink,'POST',updated);
 assert.equal(receiptResponse.status,200);
 const receipt=await receiptResponse.json();
 assertSchema('BookingAssociationUnlinkReceipt',receipt);
 assert.equal(receipt.id,id);
 assert.equal(receipt.association.state,'unlinked_by_traveler');
 assert.equal(receipt.providerMutation,false);
 assert.equal(receipt.itineraryChanged,false);
 assert.equal((await call(a,unlink,'POST',updated)).status,409);
 assert.equal((await call(a,path)).status,409);
 const after=f.inspectOwner(a.id,store=>store.get('trip'));
 assert.deepEqual(after,{...before,revision:2});
 const inbox=await (await call(a,'/me/booking-inbox')).json();
 assert.equal(inbox.items.find(i=>i.id===id).association.state,'unlinked_by_traveler');
 assert.deepEqual((await (await call(b,'/me/booking-inbox')).json()).items,[]);
 await call(a,'/session/logout','POST');
 assert.equal((await call(a,path)).status,401);
});
