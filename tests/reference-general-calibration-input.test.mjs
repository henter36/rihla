import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createGeneralCalibrationPreviewStore} from '../server/reference-general-calibration-input.mjs';
import {referenceWholeInput} from '../server/reference-whole-input.mjs';

const owner='signed-in-owner',other='other-owner',model='gpt-6.2-sol';
const store=()=>createGeneralCalibrationPreviewStore({model});
const root=new URL('../server/fixtures/general-calibration/',import.meta.url);
const profiles=readdirSync(root).filter(x=>x.endsWith('.json')).map(x=>JSON.parse(readFileSync(new URL(x,root),'utf8')));
function form(session,patch={}){
 return {requestId:session.requestId,origin:'الرياض',destination:'مسقط',startDate:'2027-05-01',endDate:'2027-05-04',travelers:{adults:2,children:0},planning:{zone:'Asia/Muscat'},...patch};
}
test('ten editable acceptance profiles are not a runtime allowlist or hidden input',()=>{
 const s=store(),ids=new Set(),runs=new Set(),requestIds=new Set();
 assert.equal(profiles.length,10);
 for(const p of profiles){
  assert.match(p.profileId,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  ids.add(p.profileId);
  assert.ok(p.acceptance.checks.length>=3);
  const session=s.createSession(owner);
  runs.add(session.runId);requestIds.add(session.requestId);
  const input={...structuredClone(p.input),requestId:session.requestId};
  const preview=s.preview(owner,input);
  assert.deepEqual(preview.input,input);
  assert.equal(preview.dispatchApproved,false);
  assert.equal(preview.networkExecuted,false);
  const body=JSON.parse(preview.requestBody.input);
  assert.equal(preview.taskIdentity.version,4);
  assert.equal(preview.status,'preview');
  assert.deepEqual(body.travelerScenario,input.travelerScenario);
  assert.equal(body.origin,input.origin??null);
  assert.ok(!Object.hasOwn(body,'acceptance')&&!Object.hasOwn(body,'profileId'));
 }
 assert.equal(ids.size,10);assert.equal(runs.size,10);assert.equal(requestIds.size,10);
});
test('arbitrary new destination, edited final form, immutable fingerprint and idempotent finalize',()=>{
 const s=store(),session=s.createSession(owner),first=form(session);
 const a=s.preview(owner,first);
 const edited={...first,destination:'تبليسي وباتومي',travelerScenario:{preferences:'تغيير أخير فعلي',totalBudget:{amount:4200,currency:'SAR'}}};
 const b=s.finalize(owner,edited);
 assert.notEqual(a.requestFingerprint,b.requestFingerprint);
 assert.equal(a.runId,b.runId);assert.equal(a.requestId,b.requestId);
 assert.equal(JSON.parse(b.requestBody.input).destination,edited.destination);
 assert.deepEqual(JSON.parse(b.requestBody.input).travelerScenario,edited.travelerScenario);
 assert.equal(s.finalize(owner,structuredClone(edited)),b);
 assert.throws(()=>s.finalize(owner,first),{code:'GENERAL_CALIBRATION_INPUT_LOCKED'});
 edited.travelerScenario.totalBudget.amount=0;
 assert.equal(b.input.travelerScenario.totalBudget.amount,4200);
 assert.throws(()=>{b.requestBody.model='different'},TypeError);
});
test('unknown origin and independent return/date-line are first-class general claims, not V3',()=>{
 const s=store(),session=s.createSession(owner);
 const unknown=form(session);delete unknown.origin;
 const a=s.preview(owner,unknown);
 assert.equal(a.status,'preview');
 assert.equal(JSON.parse(a.requestBody.input).origin,null);
 assert.deepEqual(a.contractGaps,[]);
 assert.equal(a.input.origin,undefined);
 assert.throws(()=>referenceWholeInput({...unknown,consent:true}),{code:'REFERENCE_WHOLE_INPUT_INVALID'});
 const b=s.preview(owner,form(session,{travelerScenario:{returnCity:'جدة',dateLineCrossing:true}}));
 assert.deepEqual(b.contractGaps,[]);
 assert.equal(JSON.parse(b.requestBody.input).travelerScenario.returnCity,'جدة');
 assert.equal(b.taskIdentity.version,4);
 const schema=b.requestBody.text.format.schema.properties.journey.anyOf[0].properties;
 assert.equal(schema.origin.anyOf[1].type,'null');
 assert.equal(schema.returnCity.anyOf[1].type,'null');
 assert.equal(schema.outbound.properties.segment.anyOf[1].type,'null');
 assert.equal(schema.return.properties.segment.anyOf[1].type,'null');
 assert.equal(schema.estimatedTotalCost.type,'null');
});
test('canonical fingerprints retain array order and values and ignore recursive key ordering',()=>{
 const s=store(),session=s.createSession(owner);
 const original=form(session,{travelerScenario:{preferences:'مسار حر',totalBudget:{amount:400,currency:'SAR'}}});
 const reversed=Object.fromEntries(Object.entries(original).reverse());
 reversed.travelerScenario={totalBudget:{currency:'SAR',amount:400},preferences:'مسار حر'};
 const a=s.preview(owner,original),b=s.preview(owner,reversed);
 assert.deepEqual(b,a);
 assert.equal(s.finalize(owner,reversed).inputFingerprint,a.inputFingerprint);
 assert.equal(s.finalize(owner,original).requestFingerprint,a.requestFingerprint);
 assert.throws(()=>s.finalize(owner,{...original,travelerScenario:{...original.travelerScenario,totalBudget:{amount:401,currency:'SAR'}}}),{code:'GENERAL_CALIBRATION_INPUT_LOCKED'});
});
test('travel windows cannot float years away; valid local overnight and date-line windows are preserved',()=>{
 const s=store(),session=s.createSession(owner),window=at=>({earliest:at,latest:at});
 for(const scenario of [
  {arrival:window('2030-05-01T12:00:00+04:00')},
  {departure:window('2030-05-04T12:00:00+04:00')},
  {arrival:window('2027-05-01T12:00:00+15:00')},
  {returnArrivalDate:'2030-05-04'},
  {departure:window('2027-05-04T20:00:00+04:00'),returnArrivalDate:'2027-05-01',returnArrivalZone:'Asia/Riyadh'}
 ])assert.throws(()=>s.preview(owner,form(session,{travelerScenario:scenario})),{code:'GENERAL_CALIBRATION_INPUT_INVALID'});
 for(const scenario of [
  {arrival:window('2027-05-01T23:50:00+04:00'),departure:window('2027-05-04T23:00:00+04:00'),returnArrivalDate:'2027-05-05',returnArrivalZone:'Asia/Riyadh'},
  {dateLineCrossing:true,arrival:window('2027-04-30T18:00:00-10:00'),departure:window('2027-05-03T20:00:00-10:00'),returnArrivalDate:'2027-05-05',returnArrivalZone:'Asia/Tokyo'}
 ]){
  const a=s.preview(owner,form(session,{travelerScenario:scenario}));
  assert.deepEqual(JSON.parse(a.requestBody.input).travelerScenario,scenario);
 }
});
test('owner scope and final form cannot be bypassed by raw scenario metadata or consent',()=>{
 const s=store(),session=s.createSession(owner),input=form(session);
 assert.throws(()=>s.preview(other,input),{code:'GENERAL_CALIBRATION_SESSION_NOT_FOUND'});
 assert.throws(()=>s.finalize(other,input),{code:'GENERAL_CALIBRATION_SESSION_NOT_FOUND'});
 for(const patch of [{scenario:{preferences:'hidden'}},{profileId:'CAL-09'},{runId:'CAL-03'},{consent:true},{travelerScenario:{acceptance:['hidden']}}]){
  assert.throws(()=>s.preview(owner,{...input,...patch}));
 }
 assert.throws(()=>s.preview(owner,{...input,planning:{zone:'imaginary/zone'}}));
 assert.throws(()=>s.preview(owner,{...input,destination:''}));
});
test('explicit temporal conflicts, impossible timestamps, and overlapping protected appointments fail',()=>{
 const s=store(),session=s.createSession(owner);
 for(const invalid of ['2027-02-30T10:00:00+03:00','2027-05-01T24:00:00+03:00','2027-05-01T10:00:00']){
  assert.throws(()=>s.preview(owner,form(session,{travelerScenario:{arrival:{earliest:invalid,latest:invalid}}})));
 }
 const time='2027-05-01T12:00:00+03:00',early='2027-05-01T10:00:00+03:00';
 assert.throws(()=>s.preview(owner,form(session,{travelerScenario:{arrival:{earliest:time,latest:time},departure:{earliest:early,latest:early}}})));
 const a={date:'2027-05-01',title:'protected',place:'Muscat',start:600,duration:60};
 assert.throws(()=>s.preview(owner,form(session,{fixedAppointments:[a,{...a,start:630}]})));
});

test('known appointment conflicts fail before receipt; unknown zone and explicit date-line exception remain admissible',()=>{
 const s=store(),session=s.createSession(owner),window=at=>({earliest:at,latest:at});
 const a={date:'2027-05-01',title:'fixed',place:'Muscat',start:600,duration:60};
 for(const travelerScenario of [
  {arrival:window('2027-05-01T22:00:00+04:00')},
  {departure:window('2027-05-01T10:30:00+04:00')},
  {departure:window('2027-05-04T10:00:00+04:00'),returnArrivalDate:'2027-05-03'}
 ])assert.throws(()=>s.preview(owner,form(session,{fixedAppointments:[a],travelerScenario})),{code:'GENERAL_CALIBRATION_INPUT_INVALID'});
 assert.equal(s.preview(owner,form(session,{planning:{},fixedAppointments:[a],travelerScenario:{arrival:window('2027-05-01T22:00:00+04:00')}})).status,'preview');
 assert.equal(s.preview(owner,form(session,{travelerScenario:{departure:window('2027-05-04T10:00:00+04:00'),returnArrivalDate:'2027-05-03',dateLineCrossing:true}})).status,'preview');
});

test('private V4 accepts a long multiline description without a destination, preserves its text and rejects an empty request',()=>{
 const s=store(),session=s.createSession(owner);
 const preferences='  أريد رحلة عائلية هادئة وميزانية مرنة.\r\n'+('أفضّل الأماكن الطبيعية والزيارات الثقافية دون تنقلات مرهقة.\n').repeat(8)+'  ';
 assert.ok(preferences.length>200);
 const input={requestId:session.requestId,travelerScenario:{preferences}};
 const a=s.preview(owner,input),context=JSON.parse(a.requestBody.input);
 assert.equal(context.destination,null);
 assert.equal(context.destinationCity,null);
 assert.equal(context.destinationCountry,null);
 assert.equal(context.origin,null);
 assert.equal(context.startDate,null);
 assert.equal(context.endDate,null);
 assert.equal(context.travelerScenario.preferences,preferences);
 assert.deepEqual(a.input,input);
 assert.equal(Object.hasOwn(a.input,'destination'),false);
 assert.equal(s.preview(owner,structuredClone(input)).requestFingerprint,a.requestFingerprint);
 const changed={...input,travelerScenario:{preferences:preferences+'تغيير'}};
 assert.notEqual(s.preview(owner,changed).requestFingerprint,a.requestFingerprint);
 // A separately supplied city remains a city, not a copy of the description.
 const named=s.preview(owner,{...input,destination:'مسقط'});
 assert.equal(JSON.parse(named.requestBody.input).destination,'مسقط');
 const dated=s.preview(owner,{...input,startDate:'2027-06-01',endDate:'2027-06-03'});
 assert.equal(JSON.parse(dated.requestBody.input).destination,null);
 assert.equal(dated.requestBody.text.format.name,'rihla_reference_general_journey_v4');
 for(const invalid of [
  {requestId:session.requestId},
  {requestId:session.requestId,travelerScenario:{preferences:' \n\t '}},
  {requestId:session.requestId,travelerScenario:{preferences:123}},
  {...input,destination:''},{...input,destination:null},{...input,destination:'أ\nب'}
 ])assert.throws(()=>s.preview(owner,invalid));
 assert.throws(()=>referenceWholeInput({requestId:session.requestId,origin:'الرياض',consent:true,
  startDate:'2027-06-01',endDate:'2027-06-03',travelers:{adults:1,children:0}}),{code:'REFERENCE_WHOLE_INPUT_INVALID'});
 assert.equal(s.finalize(owner,input),s.finalize(owner,structuredClone(input)));
 assert.throws(()=>s.finalize(owner,changed),{code:'GENERAL_CALIBRATION_INPUT_LOCKED'});
});
