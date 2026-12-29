import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {openFixturePublicIndex} from '../server/public-index.mjs';
import {projectTravelerAnswer} from '../server/reference-traveler-answer-projection.mjs';
import {syntheticTravelerAnswer} from '../scripts/research-general-traveler-answer-fixture.mjs';
import {generalOperatorLaunchOptions} from '../scripts/research-general-operator-web.mjs';
import {openGeneralOperatorAccess} from '../server/reference-general-operator-access.mjs';
import {openGeneralOperatorArchive} from '../server/reference-general-operator-archive.mjs';
import {readTravelerAnswerBinaryMedia,readOwnedTravelerAnswerBinaryMedia,describeTravelerAnswerBinaryMedia,describeOwnedTravelerAnswerBinaryMedia,readOwnedTravelerAnswerBinaryCandidate,travelerAnswerMedia} from '../server/reference-traveler-answer-media.mjs';

const now=Date.parse('2027-01-03T12:00:00Z'),day=86400000;
const bytes=[
 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQs4kCAAEwALVkUZVDAAAAAElFTkSuQmCC',
 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNIaVoAAALUAYfmIhM2AAAAAElFTkSuQmCC',
 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGM4MS0FAAPsAcMKNRFCAAAAAElFTkSuQmCC',
 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOwEQkAAAEwAKHRzGiVAAAAAElFTkSuQmCC'
].map(s=>Buffer.from(s,'base64'));
const policy={version:1,policies:[{id:'source',host:'example.org',pathPrefix:'/places',permission:'operator_reviewed_storage_allowed',
 permissionBasis:'synthetic source',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:2,allowSearchHints:true}]};
const grant={id:'photo',host:'photos.example.org',pathPrefix:'/public',licenseLabel:'Synthetic license',permissionBasis:'synthetic license',
 approvedUntil:'2027-01-10T00:00:00Z',metadataStorage:true,remoteDisplay:false,binaryStorage:true,reuse:true};
const editor={id:'editor',roles:['image_editor']},approver={id:'approver',roles:['image_approver']};
const source=key=>'https://example.org/places/'+key,photo=key=>'https://photos.example.org/public/'+key+'.png';
const venue=(name,key,extra={})=>({policyId:'source',sourceKey:key,destination:'City',city:'City',country:'ES',name,aliases:[],
 sourceUrl:source(key),checkedAt:'2027-01-03T00:00:00Z',...extra});
const names=[['Museum','museum'],['Gallery','gallery'],['Hotel A','hotel-a'],['Hotel B','hotel-b']];
const claim=(key,basis='published')=>({claim:'synthetic identity',basis,url:source(key),excerpt:'fixture',observedAt:'2027-01-03'});
const context={destination:'City',destinationCountry:'ES',startDate:'2027-05-04',endDate:'2027-05-05',planning:{zone:'Europe/Madrid'},ownedAppointments:[]};
function answer(){
 const raw=syntheticTravelerAnswer({model:'synthetic-only',input:JSON.stringify(context),text:{format:{name:'rihla_traveler_answer_v1'}}});
 const value=JSON.parse(raw.output[0].content[0].text),d=value.days[0],entry=d.schedule[0];
 entry.place={...entry.place,name:'Museum',country:'ES',evidence:[claim('museum')]};
 d.optionalIdeas=[{...structuredClone(entry),title:'Gallery',place:{...entry.place,name:'Gallery',evidence:[claim('gallery')]},start:null,end:null}];
 for(const [i,option] of value.lodging[0].options.entries()){
  const [name,key]=names[2+i];option.name=name;option.evidence=[claim(key)];
 }
 return value;
}
function setup(t,{reuse=true,aliases={}}={}){
 const dir=mkdtempSync(join(tmpdir(),'rihla-binary-subject-')),file=join(dir,'index.sqlite'),imagePolicy={version:1,grants:[{...grant,reuse}]};
 let clock=now,index=openFixturePublicIndex(file,policy,{imagePolicy,clock:()=>clock});
 t.after(()=>{index.close();rmSync(dir,{recursive:true,force:true})});
 const add=rows=>index.importBatch({version:1,venues:rows,sessions:[]}).venues;
 const ids=add(names.map(([name,key])=>venue(name,key,{aliases:aliases[key]??[]}))),imageIds=[];
 function addImage(itemId,key,content,quality=4,store=true){
  const imageId=index.proposeImage(editor,{itemId,grantId:'photo',url:photo(key),sourceUrl:'https://photos.example.org/public/'+key,
   attribution:'Synthetic photographer',quality,dossierRef:'dossier-'+randomUUID(),expiresAt:'2027-01-10T00:00:00Z'}).id;
  index.decideImage(approver,imageId,{decision:'approve',confirmRights:true,confirmIdentity:true});
  if(store)index.storeTrustedPublicImageBinary({imageId,url:photo(key),mimeType:'image/png',bytes:content});
  return imageId;
 }
 for(const [i,[,key]] of names.entries())imageIds.push(addImage(ids[i],key,bytes[i]));
 return {file,get index(){return index},ids,imageIds,add,addImage,advance:ms=>clock+=ms,
  reopen(){index.close();index=openFixturePublicIndex(file,policy,{imagePolicy,clock:()=>clock})}};
}
function subjects(view){
 return [{dayId:view.days[0].id,visitId:view.days[0].schedule[0].id},{dayId:view.days[0].id,visitId:view.days[0].optionalIdeas[0].id},
  ...view.lodging[0].options.map(option=>({groupId:view.lodging[0].id,optionId:option.id}))];
}
test('derive all activity/hotel subjects from current projected view, read exact binary without remote display, and preserve original',t=>{
 const h=setup(t),value=answer(),view=projectTravelerAnswer(value,context).view,before=structuredClone(view),keys=subjects(view);
 const fetch=t.mock.method(globalThis,'fetch',()=>{throw new Error('unexpected network')});
 for(const [i,subject] of keys.entries()){
  const found=readTravelerAnswerBinaryMedia(view,subject,h.index);
  assert.deepEqual(found.bytes,bytes[i]);assert.equal(found.itemId,h.ids[i]);assert.equal(found.imageId,h.imageIds[i]);
  assert.equal(found.identityVerified,true);assert.equal(found.mimeType,'image/png');
 }
 // Reuse permits local bytes; it neither confers remote display nor embeds
 // bytes in the ordinary response.
 assert.deepEqual(travelerAnswerMedia(view,h.index),[]);assert.deepEqual(view,before);
 h.reopen();assert.deepEqual(readTravelerAnswerBinaryMedia(view,keys[0],h.index).bytes,bytes[0]);
 const replaced=projectTravelerAnswer(value,context,{}, {[keys[0].visitId]:{kind:'replace_activity',optionId:keys[1].visitId}}).view;
 const changed=readTravelerAnswerBinaryMedia(replaced,keys[0],h.index);
 assert.equal(changed.imageId,h.imageIds[1]);assert.deepEqual(changed.bytes,bytes[1]);
 assert.equal(readTravelerAnswerBinaryMedia(replaced,keys[1],h.index),null);
 assert.deepEqual(view,before);assert.equal(fetch.mock.callCount(),0);
});

test('invalid, duplicated or replaced subject, arbitrary image ID and fabricated source cannot authorize bytes',t=>{
 const h=setup(t),view=projectTravelerAnswer(answer(),context).view,[subject]=subjects(view);
 const lookup=(s=subject)=>readTravelerAnswerBinaryMedia(view,s,h.index);
 assert.ok(lookup());
 for(const invalid of [{...subject,imageId:h.imageIds[2]},{...subject,url:photo('hotel-a')},{...subject,placeId:h.ids[2]},
  {dayId:subject.dayId,visitId:'missing'},{dayId:'other',visitId:subject.visitId},{visitId:subject.visitId},null,[]])assert.equal(lookup(invalid),null);
 const d=view.days[0],entry=d.schedule[0];
 d.optionalIdeas.push({...structuredClone(entry),place:null});assert.equal(lookup(),null);d.optionalIdeas.pop();
 entry.place.evidence=[claim('hotel-a')];assert.equal(lookup(),null);
 entry.place.evidence=[claim('museum','estimate')];assert.equal(lookup(),null);
 entry.place.evidence=[claim('museum')];entry.place.country='FR';assert.equal(lookup(),null);
 entry.place.country='ES';entry.place.city='Other city';assert.equal(lookup(),null);
 entry.place.city='City';assert.ok(lookup());
 h.add([venue('Museum','ambiguous-branch')]);assert.equal(lookup(),null);
 assert.equal(h.index.readVenueBinaryMedia({name:'Hotel A',city:'City',country:'ES',sourceUrls:[source('hotel-a')],imageId:h.imageIds[0]}),null);
});

test('quality fallback stays within the verified place; revocation, expiry and unavailable index omit binary only',t=>{
 const h=setup(t),view=projectTravelerAnswer(answer(),context).view,[subject]=subjects(view);
 h.addImage(h.ids[0],'higher-but-unavailable',bytes[1],5,false);
 const best=h.addImage(h.ids[0],'higher-stored',bytes[3],5);
 const get=()=>readTravelerAnswerBinaryMedia(view,subject,h.index);
 assert.equal(get().imageId,best);
 h.index.revokeImage(approver,best);
 assert.equal(get().imageId,h.imageIds[0]);
 h.index.revokeImage(approver,h.imageIds[0]);assert.equal(get(),null);
 assert.ok(readTravelerAnswerBinaryMedia(view,subjects(view)[1],h.index));
 h.advance(8*day);assert.equal(readTravelerAnswerBinaryMedia(view,subjects(view)[1],h.index),null);
 assert.equal(readTravelerAnswerBinaryMedia(view,subject,{readVenueBinaryMedia(){throw new Error('unavailable')}}),null);
 assert.equal(readTravelerAnswerBinaryMedia(view,subject),null);
});

test('binary storage alone is not reuse, even with an exact approved subject',t=>{
 const h=setup(t,{reuse:false}),view=projectTravelerAnswer(answer(),context).view;
 for(const subject of subjects(view))assert.equal(readTravelerAnswerBinaryMedia(view,subject,h.index),null);
});


test('authenticated owner access re-reads current saved revision before resolving a subject; no arbitrary view or bytes',async t=>{
 const h=setup(t,{aliases:{museum:['المتحف']}}),directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-owned-binary-')));
 const config=generalOperatorLaunchOptions(['--test-answer',directory],{CHROME_BIN:'/unused'});
 let calls=0,receipt,original;
 const options={...config.options,testTransport:async(body,callbacks)=>{
  calls++;
  const raw=syntheticTravelerAnswer(body);
  const value=answer();value.days[0].schedule[0].place.name='المتحف (Museum)';
  raw.output[0].content[0].text=JSON.stringify(value);
  original=Buffer.from(JSON.stringify(raw,null,2));receipt=structuredClone(callbacks.receipt);
  callbacks.onRawResponse(original,{httpStatus:200,providerRequestId:null});return raw;
 }};
 let access=openGeneralOperatorAccess(directory,options);
 t.after(()=>{access.close();rmSync(directory,{recursive:true,force:true})});
 let api=access.forOwner(config.owner);
 const {requestId}=api.createSession(),input={destination:'City',destinationCountry:'ES',startDate:context.startDate,endDate:context.endDate,
  planning:{zone:'Europe/Madrid'},requestId};
 const unavailable={requestId,revision:1,subject:{dayId:'day-1',visitId:'day-1-entry-1'}};
 assert.equal(readOwnedTravelerAnswerBinaryMedia(api,unavailable,h.index),null);
 assert.deepEqual(describeOwnedTravelerAnswerBinaryMedia(api,unavailable,h.index),[]);
 const locked=api.finalize(input,api.preview(input).binding),done=await api.run(requestId,locked.binding);
 assert.equal(done.status,'completed');
 const draft=api.result(requestId).travelerAnswer,[subject,alternative]=subjects(draft.view);
 const draftKey={requestId,revision:1,subject};
 const read=(key,owner=api)=>readOwnedTravelerAnswerBinaryMedia(owner,key,h.index);
 assert.deepEqual(read(draftKey).bytes,bytes[0]);
 const saved=api.trips.save(requestId,done.binding,'draft').trip;
 const savedKey={...draftKey,tripId:saved.id,revision:saved.revision};
 assert.deepEqual(read(savedKey).bytes,bytes[0]);
 const describe=(key,owner=api)=>describeOwnedTravelerAnswerBinaryMedia(owner,key,h.index);
 const issued=describe(savedKey);
 assert.equal(issued.length,1);assert.equal(issued[0].imageId,h.imageIds[0]);
 assert.ok(!Object.hasOwn(issued[0],'bytes'));
 assert.deepEqual(readOwnedTravelerAnswerBinaryCandidate(api,savedKey,h.index,issued[0].imageId).bytes,bytes[0]);
 assert.deepEqual(describe(savedKey,access.forOwner('another-owner')),[]);
 assert.equal(readOwnedTravelerAnswerBinaryCandidate(access.forOwner('another-owner'),savedKey,h.index,issued[0].imageId),null);
 assert.deepEqual(describe({...savedKey,imageId:issued[0].imageId}),[]);
 for(const key of [draftKey,savedKey])assert.equal(read(key,access.forOwner('another-owner')),null);
 for(const key of [{...savedKey,requestId:randomUUID()},{...savedKey,tripId:randomUUID()},{...savedKey,revision:1},
  {...savedKey,view:draft.view},{...savedKey,imageId:h.imageIds[0]},{...savedKey,subject:{...subject,url:photo('museum')}}, {...draftKey,revision:2}])
  assert.equal(read(key),null);
 const replacement={tripId:saved.id,baseRevision:saved.revision,kind:'replace_activity',activityId:subject.visitId,optionId:alternative.visitId};
 const preview=api.trips.previewEdit(replacement),edited=api.trips.approveEdit(replacement,preview.previewFingerprint);
 const currentKey={...savedKey,revision:edited.trip.revision};
 assert.equal(read(savedKey),null);
 assert.deepEqual(describe(savedKey),[]);
 assert.equal(readOwnedTravelerAnswerBinaryCandidate(api,savedKey,h.index,issued[0].imageId),null);
 assert.deepEqual(describe(currentKey).map(x=>x.imageId),[h.imageIds[1]]);
 assert.equal(readOwnedTravelerAnswerBinaryCandidate(api,currentKey,h.index,issued[0].imageId),null);
 assert.deepEqual(read(currentKey).bytes,bytes[1]);
 assert.equal(read({...currentKey,subject:alternative}),null);
 assert.equal(read(currentKey).attribution,'Synthetic photographer');
 access.close();access=openGeneralOperatorAccess(directory,{...options,reopen:true});api=access.forOwner(config.owner);
 assert.deepEqual(read(currentKey).bytes,bytes[1]);
 h.index.revokeImage(approver,h.imageIds[1]);
 assert.equal(read(currentKey),null);
 assert.equal(api.trips.get(saved.id).revision,currentKey.revision);
 assert.deepEqual(openGeneralOperatorArchive(directory).read(receipt).bytes,original);
 assert.equal(calls,1);
});

test('metadata-only enumeration preserves eligible ordered alternatives, never reads BLOBs, and exact delivery rejects corrupt or unrelated candidates',t=>{
 const h=setup(t),view=projectTravelerAnswer(answer(),context).view,[subject]=subjects(view);
 const corrupt=h.addImage(h.ids[0],'high-quality-corrupt',bytes[1],5),pending=h.addImage(h.ids[0],'no-file',bytes[2],5,false);
 const raw=new DatabaseSync(h.file);
 try{raw.prepare('UPDATE public_image_payloads SET bytes=? WHERE image_id=?').run(Buffer.from('corrupt'),corrupt)}finally{raw.close()}
 const originalPrepare=DatabaseSync.prototype.prepare,sql=[];
 t.mock.method(DatabaseSync.prototype,'prepare',function(query){sql.push(query);return originalPrepare.call(this,query)});
 const descriptions=describeTravelerAnswerBinaryMedia(view,subject,h.index);
 assert.deepEqual(descriptions.map(x=>x.imageId),[corrupt,h.imageIds[0]]);
 assert.ok(descriptions.every(x=>!Object.hasOwn(x,'bytes')&&x.identityVerified===true));
 assert.equal(descriptions[1].sha256,createHash('sha256').update(bytes[0]).digest('hex'));
 assert.ok(sql.some(q=>q.includes('length(bytes)')));
 assert.ok(!sql.some(q=>/SELECT\s+sha256,mime_type,received_at,bytes\s+FROM|SELECT\s+\*\s+FROM public_image_payloads/i.test(q)));
 const model={status:'projected',id:randomUUID(),requestId:randomUUID(),revision:2,view};
 const owner={trips:{get:()=>model}},locator={requestId:model.requestId,tripId:model.id,revision:2,subject};
 const read=id=>readOwnedTravelerAnswerBinaryCandidate(owner,locator,h.index,id);
 assert.equal(read(corrupt),null);
 assert.equal(read(pending),null);
 assert.equal(read(h.imageIds[1]),null);
 assert.deepEqual(read(h.imageIds[0]).bytes,bytes[0]);
 assert.equal(readTravelerAnswerBinaryMedia(view,subject,h.index).imageId,h.imageIds[0]);
 h.index.revokeImage(approver,h.imageIds[0]);
 assert.equal(read(h.imageIds[0]),null);
 assert.deepEqual(describeTravelerAnswerBinaryMedia(view,subject,h.index).map(x=>x.imageId),[corrupt]);
 h.advance(8*day);
 assert.deepEqual(describeTravelerAnswerBinaryMedia(view,subject,h.index),[]);
});

test('metadata enumeration cannot turn storage-only rights or ambiguous identity into delivery rights',t=>{
 const h=setup(t),view=projectTravelerAnswer(answer(),context).view,[subject]=subjects(view);
 assert.equal(describeTravelerAnswerBinaryMedia(view,subject,h.index).length,1);
 h.add([venue('Museum','ambiguous-branch')]);
 assert.deepEqual(describeTravelerAnswerBinaryMedia(view,subject,h.index),[]);
 const noReuse=setup(t,{reuse:false});
 assert.deepEqual(describeTravelerAnswerBinaryMedia(view,subject,noReuse.index),[]);
 assert.deepEqual(describeTravelerAnswerBinaryMedia(view,{...subject,imageId:h.imageIds[0]},h.index),[]);
});


test('compound place labels resolve only when both names belong to the same evidenced observation',t=>{
 const aliases={museum:['المتحف'],'hotel-a':['فندق ألف']};
 const h=setup(t,{aliases}),value=answer(),view=projectTravelerAnswer(value,context).view;
 const [visit,,hotel]=subjects(view),place=view.days[0].schedule[0].place,option=view.lodging[0].options[0];
 const original=structuredClone(value),fetch=t.mock.method(globalThis,'fetch',()=>{throw new Error('unexpected network')});
 const describe=subject=>describeTravelerAnswerBinaryMedia(view,subject,h.index).map(x=>x.imageId);
 for(const label of ['المتحف (Museum)','Museum (المتحف)','المتحف','Museum']){
  place.name=label;
  assert.deepEqual(describe(visit),[h.imageIds[0]]);
  assert.deepEqual(readTravelerAnswerBinaryMedia(view,visit,h.index).bytes,bytes[0]);
 }
 option.name='فندق ألف (Hotel A)';
 assert.deepEqual(describe(hotel),[h.imageIds[2]]);
 assert.deepEqual(readTravelerAnswerBinaryMedia(view,hotel,h.index).bytes,bytes[2]);
 for(const label of ['Museum (Gallery)','Museum (Other branch)','Museum (المتحف) (Annex)','Museum ( )']){
  place.name=label;
  assert.deepEqual(describe(visit),[]);
 }
 place.name='المتحف (Museum)';
 place.evidence=[claim('gallery')];assert.deepEqual(describe(visit),[]);
 place.evidence=[claim('museum')];
 place.country='FR';assert.deepEqual(describe(visit),[]);place.country='ES';
 place.city='Another city';assert.deepEqual(describe(visit),[]);place.city='City';
 const noReuse=setup(t,{reuse:false,aliases});
 assert.deepEqual(describeTravelerAnswerBinaryMedia(view,visit,noReuse.index),[]);
 // A shared name alone must not conflate a different observation or branch.
 h.add([venue('Museum','another-museum',{aliases:['متحف آخر']})]);
 assert.deepEqual(describe(visit),[h.imageIds[0]]);
 h.add([venue('Museum','same-pair-other-branch',{aliases:['المتحف']})]);
 assert.deepEqual(describe(visit),[]);
 assert.equal(readTravelerAnswerBinaryMedia(view,visit,h.index),null);
 const [combined]=h.add([venue('فندق ألف (Hotel A)','explicit-compound-branch')]);
 h.addImage(combined,'explicit-compound',bytes[3]);
 assert.deepEqual(describe(hotel),[]); // Exact compound and composed alias conflict.
 option.evidence=[claim('explicit-compound-branch')];assert.deepEqual(describe(hotel),[]);
 assert.deepEqual(value,original);
 assert.equal(fetch.mock.callCount(),0);
});
