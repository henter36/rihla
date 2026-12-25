import generationForm from '../mobile/generation-form.cjs';
import tripModel from '../mobile/ui/new-trip-model.cjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {entry,range,flexibleRequest,needsPeriod,periodView} from '../mobile/ui/general-entry.cjs';
import {cover} from '../mobile/ui/visit-media.cjs';

test('general entry has no implicit period or city, plain description suffices',()=>{
 const form={...entry(),adults:1,children:0};
 assert.throws(()=>flexibleRequest(form,'id'));
 const base={requestId:'id'};
 assert.deepEqual(flexibleRequest({...form,preferences:' جبال '},'id'),{...base,travelerScenario:{preferences:'جبال'}});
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
test('multiline wishes stay separate from a missing or explicit destination',()=>{
 const preferences='أريد رحلة عائلية\n'+'جبل '.repeat(60).trim();
 const form={...entry(),preferences};
 const expected={requestId:'id',travelerScenario:{preferences}};
 assert.deepEqual(flexibleRequest(form,'id'),expected);
 assert.deepEqual(flexibleRequest({...form,destination:'أبها'},'id'),{...expected,destination:'أبها'});
 for(const destination of ['أبها\nجازان','س'.repeat(201)]){
  assert.throws(()=>flexibleRequest({...form,destination},'id'),/رغباتك وقيود الرحلة/);
 }
});
test('only reviewed catalog metadata authorizes an unexpired photo, never a claim or citation',()=>{
 const now=Date.parse('2026-12-24');
 const image={url:'https://example.invalid/photo',delivery:'remote_only',referrerPolicy:'no-referrer',
  attribution:'Author',licenseLabel:'Licensed',validUntil:'2027-01-01T00:00:00Z'};
 const subject={dayId:'d',visitId:'v'};
 const media={...subject,itemId:'venue:'+'a'.repeat(64),identityVerified:true,displayImages:[image]};
 const photo=rows=>cover(rows,subject,now);
 assert.equal(photo([media]).credit,'Author · Licensed');
 assert.equal(photo([media,media]),null);
 assert.equal(photo(null),null);
 for(const change of [{visitId:'x'},{dayId:'x'},{itemId:'v'},{identityVerified:false}]){
  assert.equal(photo([{...media,...change}]),null);
 }
 for(const change of [{delivery:'other'},{referrerPolicy:null},{attribution:''},{url:'http://example.invalid/insecure'},{validUntil:'invalid'},{validUntil:'2026-12-23'}]){
  assert.equal(photo([{...media,displayImages:[{...image,...change}]}]),null);
 }
});

test('selecting a date range keeps a description-only general preview valid',()=>{
 const {initialForm,previewRequest}=tripModel;
 const now=Date.UTC(2026,11,25);
 const id='12345678-aaaa-bbbb-cccc-111111111111';
 const form={...initialForm(now),preferences:'رحلة بحرية\nقريبة من الجبال'};
 const body=previewRequest(form,id,now);
 assert.equal(Object.hasOwn(body,'destination'),false);
 assert.equal(body.travelerScenario.preferences,form.preferences);
 assert.equal(body.startDate,form.startDate);
 assert.equal(body.endDate,'2027-01-10');
 const {buildWholeGeneration}=generationForm;
 assert.throws(()=>buildWholeGeneration({...form,origin:'جدة'},id,true,now),/الوجهة/);
 assert.throws(()=>previewRequest({...form,preferences:'  '},id,now),/الوجهة/);
 assert.throws(()=>previewRequest({...form,startDate:'2020-03-01'},id,now),/مستقبلية/);
});
