import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openFixturePublicIndex} from '../server/public-index.mjs';
import {travelerAnswerMedia} from '../server/reference-traveler-answer-media.mjs';
import {projectTravelerAnswer} from '../server/reference-traveler-answer-projection.mjs';
import {syntheticTravelerAnswer} from '../scripts/research-general-traveler-answer-fixture.mjs';
import {openGeneralOperatorAccess} from '../server/reference-general-operator-access.mjs';
import {jsonHash} from '../server/reference-general-rehearsal-record.mjs';
import {cover} from '../mobile/ui/visit-media.cjs';

const now=Date.parse('2027-01-03T12:00:00Z'),DAY=86400000,model='synthetic-only',owner='synthetic-owner';
const policy={version:1,policies:[{id:'venue',host:'example.org',pathPrefix:'/places',permission:'operator_reviewed_storage_allowed',
 permissionBasis:'synthetic venue rights',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:7,allowSearchHints:false}]};
const imagePolicy={version:1,grants:[{id:'photos',host:'photos.example.org',pathPrefix:'/public',licenseLabel:'Synthetic license',
 permissionBasis:'synthetic approved image rights',approvedUntil:'2027-01-10T00:00:00Z',metadataStorage:true,remoteDisplay:true,binaryStorage:false,reuse:false}]};
const editor={id:'editor',roles:['image_editor']},approver={id:'approver',roles:['image_approver']};
const source=key=>'https://example.org/places/'+key;
const venue=(name,key,extra={})=>({policyId:'venue',sourceKey:key,destination:'City',name,aliases:[],city:'City',country:'ES',
 sourceUrl:source(key),checkedAt:'2027-01-03T00:00:00Z',...extra});
const claim=(key,basis='published')=>({claim:'synthetic identity',basis,url:source(key),excerpt:'fixture',observedAt:'2027-01-03'});
const venues=[venue('Museum','museum',{aliases:['Museo']}),venue('Hotel A','hotel-a'),venue('Hotel B','hotel-b'),venue('Gallery','gallery')];
const form={destination:'City',destinationCity:'City',destinationCountry:'ES',startDate:'2027-05-04',endDate:'2027-05-05',planning:{zone:'Europe/Madrid'}};
const context={...form,ownedAppointments:[]};

function answer(body={model,input:JSON.stringify(context),text:{format:{name:'rihla_traveler_answer_v1'}}}){
 const response=syntheticTravelerAnswer(body),value=JSON.parse(response.output[0].content[0].text),day=value.days[0],entry=day.schedule[0];
 entry.place={...entry.place,name:'Museo',country:'ES',evidence:[claim('museum')]};
 day.optionalIdeas=[{...structuredClone(entry),title:'Gallery',place:{...entry.place,name:'Gallery',evidence:[claim('gallery')]},start:null,end:null}];
 for(const [i,option] of value.lodging[0].options.entries()){
  option.name='Hotel '+(i===0?'A':'B');option.evidence=[claim(i===0?'hotel-a':'hotel-b')];
 }
 response.output[0].content[0].text=JSON.stringify(value);
 return {response,value};
}
function setup(t){
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'rihla-native-media-'))),file=join(dir,'index.sqlite');
 let clock=now,index=openFixturePublicIndex(file,policy,{clock:()=>clock,imagePolicy});
 t.after(()=>{index.close();rmSync(dir,{recursive:true,force:true})});
 function add(rows){return index.importBatch({version:1,venues:rows,sessions:[]}).venues}
 const ids=add(venues);
 const imageIds=ids.map((itemId,i)=>{
  const {id}=index.proposeImage(editor,{itemId,grantId:'photos',url:'https://photos.example.org/public/'+i+'.jpg',
   sourceUrl:'https://photos.example.org/public/'+i,attribution:'Synthetic photographer',dossierRef:'dossier-'+randomUUID(),quality:4,
   expiresAt:'2027-01-10T00:00:00Z'});
  index.decideImage(approver,id,{decision:'approve',confirmRights:true,confirmIdentity:true});return id;
 });
 return {get index(){return index},ids,imageIds,add,advance:ms=>clock+=ms,reopen(){index.close();index=openFixturePublicIndex(file,policy,{clock:()=>clock,imagePolicy})}};
}
const view=()=>projectTravelerAnswer(answer().value,context).view;
function expectMedia(h,v){
 const bindings=travelerAnswerMedia(v,h.index),bySubject=new Map(bindings.map(b=>[b.visitId??b.optionId,b]));
 assert.equal(bindings.length,4);
 for(const [i,subject] of [v.days[0].schedule[0].id,v.lodging[0].options[0].id,v.lodging[0].options[1].id,v.days[0].optionalIdeas[0].id].entries()){
  const binding=bySubject.get(subject);assert.equal(binding.itemId,h.ids[i]);
  assert.equal(binding.displayImages[0].id,h.imageIds[i]);
  assert.equal(cover(bindings,binding,now).uri,'https://photos.example.org/public/'+i+'.jpg');
 }
 return bindings;
}

test('native activities, optional ideas and every hotel option use the same approved index, without changing the view',t=>{
 const h=setup(t),v=view(),before=structuredClone(v),fetch=t.mock.method(globalThis,'fetch',()=>{throw new Error('no network')});
 const bindings=expectMedia(h,v);assert.deepEqual(v,before);
 assert.ok(!bindings.some(row=>row.dayId===v.days[1].id));
 h.reopen();assert.deepEqual(expectMedia(h,v),bindings);
 // The original slot ID survives replacement: resolve the new idea's own
 // identity, never reuse the old image just because the slot ID is stable.
 const replaced=projectTravelerAnswer(answer().value,context,{},
  {[v.days[0].schedule[0].id]:{kind:'replace_activity',optionId:v.days[0].optionalIdeas[0].id}}).view;
 const updated=travelerAnswerMedia(replaced,h.index);
 assert.equal(updated.find(row=>row.visitId===v.days[0].schedule[0].id).itemId,h.ids[3]);
 assert.ok(!updated.some(row=>row.visitId===v.days[0].optionalIdeas[0].id));
 assert.equal(fetch.mock.callCount(),0);
});

test('no image for a different source, locality, nonpublished citation or ambiguous branch/shared page',t=>{
 const h=setup(t),v=view(),entry=v.days[0].schedule[0];
 const photo=()=>travelerAnswerMedia(v,h.index).find(row=>row.visitId===entry.id);
 assert.ok(photo());
 entry.place.evidence=[claim('hotel-a')];assert.equal(photo(),undefined);
 entry.place.evidence=[claim('museum','estimate')];assert.equal(photo(),undefined);
 entry.place.evidence=[claim('museum')];entry.place.country='FR';assert.equal(photo(),undefined);
 entry.place.country='ES';entry.place.city='Other city';assert.equal(photo(),undefined);
 entry.place.city='City';assert.ok(photo());
 h.add([venue('Museum','other-branch',{aliases:['Museo']})]);assert.equal(photo(),undefined);
 h.add([venue('Different gallery','different-gallery',{sourceUrl:source('gallery')})]);
 const bindings=travelerAnswerMedia(v,h.index);
 assert.equal(bindings.length,2);assert.ok(bindings.every(row=>row.groupId===v.lodging[0].id));
});

test('revocation, expired rights and missing index are per-display omissions, not a failed or altered program',t=>{
 const h=setup(t),v=view(),before=structuredClone(v);
 h.index.revokeImage(approver,h.imageIds[1]);
 assert.equal(travelerAnswerMedia(v,h.index).length,3);
 h.advance(8*DAY);assert.deepEqual(travelerAnswerMedia(v,h.index),[]);
 assert.deepEqual(travelerAnswerMedia(v,{displayVenueMedia(){throw new Error('unavailable')}}),[]);
 assert.deepEqual(travelerAnswerMedia(v),[]);assert.deepEqual(v,before);
});

test('owner draft, save, edit and restart resolve the same current catalog without changing raw bytes or repeating transport',async t=>{
 const h=setup(t),dir=realpathSync(mkdtempSync(join(tmpdir(),'rihla-native-media-owner-')));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const rates={inputUsdPerMillion:1,cachedUsdPerMillion:0.1,outputUsdPerMillion:2,searchUsdPerCall:0.01};
 const grant={grantId:randomUUID(),scope:'operator_test',storageDirectory:dir,ownerId:owner,decisionRef:'synthetic-only',model,
  approvedAt:now-1000,expiresAt:now+3600000,maxRequests:1,perRequestMicros:10000000,totalMicros:10000000,
  inputTokenAllowance:500000,timeoutMs:900000,requestFingerprints:null,ratesFingerprint:jsonHash(rates)};
 let calls=0;
 const settings={testOnly:true,model,grant,travelerAnswer:true,clock:()=>now,env:{RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})},
  testTransport:async(body,callbacks)=>{calls++;const {response}=answer(body);callbacks.onRawResponse(Buffer.from(JSON.stringify(response,null,2)),{httpStatus:200,providerRequestId:null});return response;}};
 let access=openGeneralOperatorAccess(dir,settings);t.after(()=>access.close());
 let api=access.forOwner(owner),session=api.createSession(),requestId=session.requestId;
 const input={...form,requestId},preview=api.preview(input);api.finalize(input,preview.binding);
 const state=await api.run(requestId,preview.binding),draft=api.result(requestId),original=structuredClone(draft.response);
 const bindings=expectMedia(h,draft.travelerAnswer.view),saved=api.trips.save(requestId,state.binding,'draft');
 const first=api.trips.get(saved.trip.id);
 assert.deepEqual(expectMedia(h,first.view),bindings);
 const choice=first.choices[0],command={tripId:first.id,baseRevision:first.revision,activityId:choice.id,proposedStart:choice.proposedStart};
 const edit=api.trips.previewEdit(command);api.trips.approveEdit(command,edit.previewFingerprint);
 const edited=api.trips.get(first.id);assert.deepEqual(expectMedia(h,edited.view),bindings);
 access.close();h.reopen();access=openGeneralOperatorAccess(dir,{...settings,reopen:true,recoveryOnly:true});api=access.forOwner(owner);
 assert.deepEqual(api.trips.get(first.id),edited);assert.deepEqual(expectMedia(h,edited.view),bindings);
 assert.deepEqual(api.result(requestId).response,original);assert.equal(calls,1);
});
