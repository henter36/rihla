import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,readFileSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openFixturePublicIndex} from '../server/public-index.mjs';
import {travelerAnswerMedia} from '../server/reference-traveler-answer-media.mjs';
import {syntheticTravelerAnswer} from '../scripts/research-general-traveler-answer-fixture.mjs';
import * as launcher from '../scripts/research-general-operator-web.mjs';

const day=86400000,now=Date.now(),stamp=value=>new Date(value).toISOString().replace(/\.\d{3}Z$/,'Z');
const name='Synthetic Museum',url='https://example.org/places/museum';
const policy={version:1,policies:[{id:'public',host:'example.org',pathPrefix:'/places',permission:'operator_reviewed_storage_allowed',
 permissionBasis:'synthetic test rights',approvedUntil:stamp(now+30*day),venueDays:30,sessionDays:2,allowSearchHints:true}]};
const images={version:1,grants:[{id:'image',host:'photos.example.org',pathPrefix:'/public',licenseLabel:'Synthetic',permissionBasis:'synthetic rights',
 approvedUntil:stamp(now+14*day),metadataStorage:true,remoteDisplay:true,binaryStorage:false,reuse:false}]};
const form={destination:'City',destinationCountry:'ES',startDate:'2027-05-04',endDate:'2027-05-05',planning:{zone:'Europe/Madrid'}};
function directory(t){
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'rihla-launcher-library-')));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;
}
const names={db:'public-index-test.sqlite',policy:'public-index-test-policy.json',images:'public-index-test-images.json'};
function seed(dir){
 writeFileSync(join(dir,names.policy),JSON.stringify(policy));writeFileSync(join(dir,names.images),JSON.stringify(images));
 const index=openFixturePublicIndex(join(dir,names.db),policy,{imagePolicy:images});
 try{
  const id=index.importBatch({version:1,venues:[{policyId:'public',sourceKey:'museum',destination:'City',name,aliases:[],city:'City',country:'ES',
   sourceUrl:url,checkedAt:stamp(now)}],sessions:[]}).venues[0];
  const image=index.proposeImage({id:'editor',roles:['image_editor']},{itemId:id,grantId:'image',url:'https://photos.example.org/public/museum.jpg',
   sourceUrl:'https://photos.example.org/public/museum',attribution:'Synthetic',dossierRef:'dossier-'+randomUUID(),quality:4,expiresAt:stamp(now+7*day)});
  index.decideImage({id:'approver',roles:['image_approver']},image.id,{decision:'approve',confirmRights:true,confirmIdentity:true});return id;
 }finally{index.close()}
}
function setup(dir,transport,requestId){
 const args=['--test-answer',dir,...(requestId?[requestId]:[])];
 const value=launcher.generalOperatorLaunchOptions(args,{CHROME_BIN:'/unused-chrome'});
 value.options.testTransport=transport;return value;
}
function reply(body,callbacks){
 const raw=syntheticTravelerAnswer(body),answer=JSON.parse(raw.output[0].content[0].text);
 answer.days[0].schedule[0].place={name,address:null,city:'City',country:'ES',evidence:[{claim:'Synthetic identity',basis:'published',url,excerpt:null,observedAt:stamp(now)}]};
 raw.output[0].content[0].text=JSON.stringify(answer);
 callbacks.onRawResponse(Buffer.from(JSON.stringify(raw,null,2)),{httpStatus:200,providerRequestId:null});
 return raw;
}
function launch(settings,callback){
 return launcher.launchConfiguredOwnerGeneralWeb(settings,{exportSite:()=>{},report:()=>{},launch:callback});
}
test('configured owner launcher uses one durable test index for native model context and media; reopens and recovers without invoking transport again',async t=>{
 const dir=directory(t),itemId=seed(dir);let calls=0,receipt,requestId,original,handle,trip;
 const transport=async(body,callbacks)=>{
  calls++;const hints=JSON.parse(body.input).libraryKnowledge;
  assert.deepEqual(hints.observations.map(x=>x.name),[name]);return reply(body,callbacks);
 };
 await launch(setup(dir,transport),async(_path,settings)=>{
  handle=settings.libraryIndex;assert.ok(handle);assert.equal(calls,0);
  const api=settings.access.forOwner(settings.owner),input={...form,requestId:settings.requestId};
  requestId=input.requestId;
  const preview=api.preview(input),locked=api.finalize(input,preview.binding);
  const done=await api.run(requestId,locked.binding);receipt=done.receipt.receiptId;
  const result=api.result(requestId);original=result.response;
  const media=travelerAnswerMedia(result.travelerAnswer.view,handle);
  assert.equal(media[0].itemId,itemId);assert.equal(media[0].displayImages[0].url,'https://photos.example.org/public/museum.jpg');
  trip=api.trips.save(requestId,done.binding,'draft').trip;
 });
 assert.throws(()=>handle.modelPlaceKnowledge({destination:'City'}));
 await launch(setup(dir,async()=>assert.fail('must not regenerate'),requestId),async(_path,settings)=>{
  const api=settings.access.forOwner(settings.owner),state=api.recover(requestId);
  assert.equal(state.receipt.receiptId,receipt);assert.deepEqual(api.result(requestId).response,original);
  const view=api.trips.get(trip.id).view;assert.equal(travelerAnswerMedia(view,settings.libraryIndex)[0].itemId,itemId);
  assert.equal((await api.run(requestId,state.binding)).receipt.receiptId,receipt);
 });
 assert.equal(calls,1);
});

test('missing, corrupt and ineligible optional catalog never blocks a native launch; no creation or V4/live access',async t=>{
 const dir=directory(t),transport=async(body,callbacks)=>{assert.equal(JSON.parse(body.input).libraryKnowledge,undefined);return reply(body,callbacks)};
 const config=setup(dir,transport);
 assert.equal(launcher.openOwnerTestLibrary(config),undefined);
 assert.ok(!existsSync(join(dir,names.db)));
 writeFileSync(join(dir,names.db),'not SQLite');writeFileSync(join(dir,names.policy),JSON.stringify(policy));
 assert.equal(launcher.openOwnerTestLibrary(config),undefined);
 assert.equal(readFileSync(join(dir,names.db),'utf8'),'not SQLite');
 await launch(config,async(_path,settings)=>{
  assert.equal(settings.libraryIndex,undefined);
  const api=settings.access.forOwner(settings.owner),input={...form,requestId:settings.requestId};
  const preview=api.preview(input),locked=api.finalize(input,preview.binding);
  assert.equal((await api.run(input.requestId,locked.binding)).status,'completed');
 });
 rmSync(join(dir,names.db));seed(dir);
 const reopened=setup(dir,transport);
 for(const opts of [{...reopened,testOnly:false},{...reopened,options:{...reopened.options,travelerAnswer:false}},{...reopened,recoveryOnly:true}]){
  assert.equal(launcher.openOwnerTestLibrary(opts),undefined);
 }
 writeFileSync(join(dir,names.images),'{invalid json');
 assert.equal(launcher.openOwnerTestLibrary(reopened),undefined);
 // A symlink to another catalog is never opened, even if its policy is valid.
 const other=directory(t);seed(other);rmSync(join(dir,names.db));rmSync(join(dir,names.images));
 symlinkSync(join(other,names.db),join(dir,names.db));
 assert.equal(launcher.openOwnerTestLibrary(reopened),undefined);
});
test('launcher closes the catalog and access when browser startup fails',async t=>{
 const dir=directory(t);seed(dir);let handle,access;
 await assert.rejects(launch(setup(dir,async()=>assert.fail('startup must not dispatch')),async(_path,settings)=>{
  handle=settings.libraryIndex;access=settings.access;assert.ok(handle);throw new Error('browser unavailable');
 }),/browser unavailable/);
 assert.throws(()=>handle.modelPlaceKnowledge({destination:'City'}));
 assert.throws(()=>access.forOwner('general-test-owner').createSession());
});
