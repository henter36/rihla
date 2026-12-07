// #307: lodging and booking-change request bodies are documented in the
// contract and accepted by the server exactly as documented.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertSchema} from './contract-response-check.mjs';
import {previewLodgingPlan} from '../server/lodging-plan.mjs';
import {previewBookingChange} from '../server/booking-change.mjs';
const ex=name=>JSON.parse(readFileSync(new URL('../contracts/examples/current/'+name+'.json',import.meta.url),'utf8'));
const yaml=readFileSync(new URL('../contracts/openapi.yaml',import.meta.url),'utf8');
const now=Date.parse('2027-01-01T00:00:00Z'),dates=['2027-01-02','2027-01-03','2027-01-04','2027-01-05'];
const lodgingTrip=()=>({id:'lodging-trip',revision:1,routes:[],days:dates.map((date,i)=>({id:'d'+(i+1),date,zone:'Europe/Madrid',start:480,end:1140,startPlace:i===0?'Airport':'Old-base',endPlace:i===3?'Airport':'Old-base',mode:'walk',activities:[{id:'visit-'+i,title:'Visit '+i,place:'Visit-'+i,start:720,duration:30}]}))});
const bookingTrip=()=>({id:'booking-trip',revision:1,routes:[],days:[{id:'d1',date:'2027-01-02',zone:'Europe/Madrid',start:540,end:1200,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[{id:'visit',title:'Museum',place:'Museum',start:600,duration:60}]}]});
const operation=id=>yaml.split(/^ {4}post:\n/m).find(b=>b.includes('operationId: "'+id+'"'));
test('change endpoints document their request bodies instead of Unverified',()=>{
 for(const [id,schema] of [['lodgingPreview','LodgingPreviewRequest'],['lodgingAccept','ChangeAcceptance'],['bookingPreview','BookingPreviewRequest'],['bookingAccept','ChangeAcceptance']]){
  const request=operation(id).split('      responses:')[0];
  assert.ok(request.includes('#/components/schemas/'+schema),id);
  assert.ok(!request.includes('Unverified'),id);
 }
});
test('lodging example matches the schema and the server accepts it as written',()=>{
 const body=ex('lodging-preview-request');
 assertSchema('LodgingPreviewRequest',body);
 const r=previewLodgingPlan(lodgingTrip(),body,{now});
 assert.equal(r.status,'lodging_plan_preview');assert.deepEqual(r.stays.map(s=>s.nights),[2,1]);
 assert.throws(()=>assertSchema('LodgingPreviewRequest',{...body,note:'x'}),/unexpected note/);
 assert.throws(()=>assertSchema('LodgingPreviewRequest',{...body,stays:[{...body.stays[0],id:'bad id'}]}));
 assert.throws(()=>assertSchema('LodgingPreviewRequest',{...body,stays:[{...body.stays[0],checkInMinute:1440}]}));
});
test('booking examples: confirmed and cancelled are exclusive shapes, both accepted by the server',()=>{
 const add=ex('booking-preview-request'),cancel=ex('booking-cancel-request');
 assertSchema('BookingPreviewRequest',add);assertSchema('BookingPreviewRequest',cancel);
 const trip=bookingTrip(),first=previewBookingChange(trip,add,{now});
 assert.equal(first.kind,'add');assert.equal(first.canAccept,true);assert.equal(first.providerMutation,false);
 const saved={...first.proposal.next,revision:2},second=previewBookingChange(saved,cancel,{now});
 assert.equal(second.kind,'cancel');assert.equal(second.canAccept,true);
 // A cancellation carries no schedule fields; a confirmation needs them all.
 assert.throws(()=>assertSchema('BookingPreviewRequest',{...cancel,dayId:'d1'}));
 const {start,...noStart}=add;assert.equal(start,1020);
 assert.throws(()=>assertSchema('BookingPreviewRequest',noStart));
 assert.throws(()=>assertSchema('BookingPreviewRequest',{...add,serviceType:'cruise'}));
 assert.throws(()=>previewBookingChange(bookingTrip(),{...cancel,baseRevision:1,dayId:'d1'},{now}),{code:'BOOKING_INPUT_INVALID'});
});
test('acceptance is exactly three fields',()=>{
 const body=ex('change-acceptance');
 assertSchema('ChangeAcceptance',body);
 assert.throws(()=>assertSchema('ChangeAcceptance',{...body,acceptChange:false}));
 assert.throws(()=>assertSchema('ChangeAcceptance',{...body,extra:1}),/unexpected extra/);
});
