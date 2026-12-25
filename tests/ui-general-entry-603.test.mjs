import test from 'node:test';
import assert from 'node:assert/strict';
import {entry,range,flexibleRequest,needsPeriod,periodView} from '../mobile/ui/general-entry.cjs';
import {cover} from '../mobile/ui/visit-media.cjs';

test('general entry has no implicit period or city, plain description suffices',()=>{
 const form={...entry(),adults:1,children:0};
 assert.throws(()=>flexibleRequest(form,'id'));
 const base={requestId:'id'};
 assert.deepEqual(flexibleRequest({...form,preferences:' جبال '},'id'),{...base,destination:'جبال'});
 assert.deepEqual(flexibleRequest({...form,destination:' جدة '},'id'),{...base,destination:'جدة'});
 const fixed={date:'2027-04-15',title:'موعد',place:'القاهرة',start:'10:00',duration:'120'};
 const cleared=range({...form,startDate:'2027-04-14',lastDate:'2027-04-17',fixed:[fixed],destination:'القاهرة'}, {start:null,end:null});
 assert.deepEqual(flexibleRequest(cleared,'id').fixedAppointments,[{...fixed,start:600,duration:120}]);
 const selected=flexibleRequest({...form,partySelected:true,destination:'دبي',durationDays:4,preferences:'متاحف'},'id');
 assert.deepEqual(selected,{...base,destination:'دبي',durationDays:4,travelers:{adults:1,children:0},travelerScenario:{preferences:'متاحف'}});
 assert.deepEqual(periodView({startDate:'2026-12-31',endDate:'2027-01-03',durationDays:4,reason:'إجازة'}),
  {label:'31 ديسمبر 2026 — 3 يناير 2027 · 4 أيام',reason:'إجازة'});
 const one=range(form,{start:'2027-01-31'});
 assert.ok(needsPeriod(one));
 const both=range(one,{end:'2027-02-03'});
 assert.equal(both.days,4);
 assert.equal(needsPeriod(both),false);
 assert.deepEqual(range(both,{start:null,end:null}),{...form,customize:true});
});
test('visit photo needs an unambiguous approved local asset for this day and place',()=>{
 const day={id:'d',city:'A'},visit={id:'v',place:{name:'Museum'}};
 const media={dayId:'d',city:'A',placeName:'Museum',visitId:'v',placeVerified:true,
  license:{display:true,attribution:'Author'},alt:'Hall',uri:'data:image/png;base64,AAAA'};
 const photo=rows=>cover(rows,day,visit);
 assert.equal(photo([media]).credit,'Author');
 assert.equal(photo([media,media]),null);
 for(const change of [{visitId:'x'},{dayId:'x'},{placeName:'X'},{city:'B'},{placeVerified:false},{license:{}},{uri:'https://example.invalid/image'},{alt:''}]){
  assert.equal(photo([{...media,...change}]),null);
 }
});
