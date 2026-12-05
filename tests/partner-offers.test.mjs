import test from 'node:test';
import assert from 'node:assert/strict';
import {createPartnerOfferRegistry,partnerBookingStates,configuredPartnerOffers} from '../server/partner-offers.mjs';
const partner=(partnerId,isAffiliate=false)=>({partnerId,partnerName:partnerId,hostname:'example.invalid',url:'https://example.invalid/reserve?lang=ar',isAffiliate,parameters:{product:'product',date:'date',adults:'adults',children:'children'}});
const trip={id:'trip-a',travelers:{adults:2,children:1},days:[{date:'2027-01-02',activities:[{id:'a',title:'Museum',place:'Venue'}]}]};
const match=(partnerId,productRef='p&x=1')=>({tripId:'trip-a',activityId:'a',title:'Museum',place:'Venue',partnerId,productRef,matchedBy:'synthetic-reviewer',verifiedAt:'2026-12-01T00:00:00.000Z'});
test('explicit matches encode current date and party without claiming price or availability',()=>{
  const r=createPartnerOfferRegistry({partners:[partner('p')],matches:[match('p')]});
  const {offers}=r.list(trip,'a');
  assert.equal(offers.length,1);
  const o=offers[0],url=new URL(o.deepLink);
  assert.equal(url.hostname,'example.invalid');
  assert.equal(url.searchParams.get('product'),'p&x=1');
  assert.equal(url.searchParams.get('date'),'2027-01-02');
  assert.equal(url.searchParams.get('adults'),'2');
  assert.equal(url.searchParams.get('children'),'1');
  assert.equal(url.searchParams.get('x'),null);
  assert.equal(o.availability,'unknown');
  assert.equal(o.price,null);
  assert.equal(o.cancellation,null);
  assert.equal(o.rating,null);
  const old=r.list({...trip,travelers:undefined},'a').offers[0];
  assert.equal(new URL(old.deepLink).searchParams.has('adults'),false);
});
test('no match, stale identity, and other trip do not produce offers',()=>{
  const r=createPartnerOfferRegistry({partners:[partner('p')],matches:[match('p')]});
  assert.deepEqual(createPartnerOfferRegistry().list(trip,'a').offers,[]);
  assert.deepEqual(r.list({...trip,id:'trip-b'},'a').offers,[]);
  const changed=structuredClone(trip);
  changed.days[0].activities[0].place='Different venue';
  assert.deepEqual(r.list(changed,'a').offers,[]);
  assert.throws(()=>r.list(trip,'missing'),{status:404});
});
test('affiliate flag cannot alter the ordering',()=>{
  const list=(a,b)=>createPartnerOfferRegistry({partners:[partner('z',a),partner('a',b)],matches:[match('z'),match('a')]}).list(trip,'a').offers.map(o=>o.partnerId);
  assert.deepEqual(list(true,false),['a','z']);
  assert.deepEqual(list(false,true),['a','z']);
});
test('reject unsafe partner URLs, ambiguous parameters and duplicate matches',()=>{
  for(const url of ['http://example.invalid/reserve','https://evil.invalid/reserve','https://user@example.invalid/reserve','https://example.invalid:444/reserve','https://example.invalid/reserve?product=other']){
    assert.throws(()=>createPartnerOfferRegistry({partners:[{...partner('p'),url}]}));
  }
  assert.throws(()=>createPartnerOfferRegistry({partners:[{...partner('p'),parameters:{product:'x',date:'x'}}]}));
  assert.throws(()=>createPartnerOfferRegistry({partners:[partner('p')],matches:[match('p'),match('p')]}));
});

test('at most three independently ordered links; booked or completed visits receive none',()=>{
 const ids=['d','c','b','a'],r=createPartnerOfferRegistry({partners:ids.map(id=>partner(id)),matches:ids.map(id=>match(id))});
 assert.deepEqual(r.list(trip,'a').offers.map(o=>o.partnerId),['a','b','c']);
 for(const change of [{bookingKey:'confirmed'},{completed:true}]){
  const t=structuredClone(trip);Object.assign(t.days[0].activities[0],change);
  assert.deepEqual(r.list(t,'a').offers,[]);
 }
});
test('card booking state shares exactly the offer registry without upgrading verification',()=>{
 const registry=createPartnerOfferRegistry({partners:[partner('p')],matches:[match('p')]});
 const model={days:[{items:[{kind:'activity',activityId:'a',bookingState:'unknown',verifiedAt:null},{kind:'booking',activityId:'a',bookingState:'confirmed'},{kind:'note',text:'x'}]}]};
 const projected=partnerBookingStates(model,trip,registry);
 assert.equal(projected.days[0].items[0].bookingState,'bookable');
 assert.equal(projected.days[0].items[0].verifiedAt,null);
 assert.equal(projected.days[0].items[1].bookingState,'confirmed');
 assert.equal(model.days[0].items[0].bookingState,'unknown');
 assert.equal(partnerBookingStates(model,trip,configuredPartnerOffers({})).days[0].items[0].bookingState,'unknown');
});
