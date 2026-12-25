import test from 'node:test';
import assert from 'node:assert/strict';
import {entry,range,flexibleRequest,needsPeriod} from '../mobile/ui/general-entry.cjs';
import {cover} from '../mobile/ui/visit-media.cjs';

test('general entry has no implicit period or city, plain description suffices',()=>{
 const form={...entry(),adults:1,children:0};
 assert.throws(()=>flexibleRequest(form,'id'));
 const base={requestId:'id',travelers:{adults:1,children:0}};
 assert.deepEqual(flexibleRequest({...form,preferences:' جبال '},'id'),{...base,travelerScenario:{preferences:'جبال'}});
 assert.deepEqual(flexibleRequest({...form,destination:' جدة '},'id'),{...base,destination:'جدة'});
 const one=range(form,{start:'2027-01-31'});
 assert.ok(needsPeriod(one));
 const both=range(one,{end:'2027-02-03'});
 assert.equal(both.days,4);
 assert.equal(needsPeriod(both),false);
 assert.deepEqual(range(both,{start:null,end:null}),form);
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
