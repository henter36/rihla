import test from 'node:test';
import assert from 'node:assert/strict';
import {photoSession} from '../mobile/scripts/stored-answer-photos.mjs';
import media from '../mobile/ui/visit-media.cjs';

function setup(){
 const visit={dayId:'day',visitId:'visit'},stay={groupId:'hotel',optionId:'room'};
 const model={id:'trip',requestId:'request',revision:2,view:{
  days:[{id:'day',schedule:[],optionalIdeas:[{kind:'meal',id:'visit',place:{}}]}],
  lodging:[{id:'hotel',options:[{id:'room'}]}]
 }};
 const original=structuredClone(model);
 const row={identityVerified:true,itemId:'venue:'+'a'.repeat(64),imageId:'secret',sha256:'digest',
  url:'https://example.org/secret',bytes:Buffer.from('private'),mimeType:'image/png',
  attribution:'Artist',licenseLabel:'License',validUntil:new Date(Date.now()+60000).toISOString()};
 const candidates=[row],reads=[];
 const readers={
  describeOwnedTravelerAnswerBinaryMedia:()=>candidates.map(candidate=>{
   const descriptor={...candidate};
   delete descriptor.bytes;
   return descriptor;
  }),
  readOwnedTravelerAnswerBinaryCandidate:(owner,locator,index,imageId)=>{
   reads.push(imageId);
   assert.deepEqual(locator,{requestId:'request',tripId:'trip',revision:2,subject:visit});
   assert.equal(owner.trips.get(locator.tripId),row);
   return candidates.find(candidate=>candidate.imageId===imageId);
  },
 };
 const session={id:'request',trips:{detail:()=>row}};
 const photos=photoSession(session,{},readers,async()=>Buffer.from('rendered'));
 const rows=photos.decorate(model,[{...visit,url:'secret'}]);
 assert.deepEqual(original,model);
 assert.equal(rows.length,2);
 assert.doesNotMatch(JSON.stringify(rows),/secret|digest|bytes/);
 const url=media.cover(rows,visit).uri;
 return {photos,rows,visit,stay,url,row,model,reads,candidates};
}
test('stored visit and lodging use only opaque local URLs with credit',async()=>{
 const {rows,visit,stay,url,photos}=setup();
 assert.equal(media.cover(rows,stay).credit,'Artist · License');
 assert.equal((await photos.read(url)).toString(),'rendered');
 assert.equal(await photos.read(url+'?id=secret'),null);
 for(const invalid of [url+'?x',url+'#x','/'+url,'https://example.org'+url,'/general/test-photo/secret']){
  rows[0].displayImages[0].url=invalid;
  assert.equal(media.cover(rows,visit),null);
 }
});
test('retire handles on view change and recheck ownership and rights after rendering',async()=>{
 const {photos,model,row,url}=setup();
 const pending=photos.read(url);
 row.identityVerified=false;
 assert.equal(await pending,null);
 row.identityVerified=true;
 row.sha256='changed';
 assert.equal(await photos.read(url),null);
 row.sha256='digest';
 photos.decorate({...model,revision:3},[]);
 assert.equal(await photos.read(url),null);
});
test('expired or invalid grants cannot issue or serve handles',async()=>{
 for(const expiry of ['invalid','2000-01-01T00:00:00Z']){
  const {photos,row,url,model}=setup();
  row.validUntil=expiry;
  assert.equal(await photos.read(url),null);
  assert.deepEqual(photos.decorate(model,[]),[]);
 }
});

test('a failed local cover keeps a unique licensed alternative for the same venue only',async()=>{
 const {photos,row,model,visit,stay}=setup();
 const second={url:'https://example.org/second.jpg',delivery:'remote_only',referrerPolicy:'no-referrer',
  attribution:'Second artist',licenseLabel:'Second license',validUntil:row.validUntil};
 const binding={...visit,itemId:row.itemId,identityVerified:true,displayImages:[
  {...second,url:row.url},{...second,delivery:'test_local'},second,second
 ]};
 const rows=photos.decorate(model,[binding]);
 const first=media.cover(rows,visit);
 assert.match(first.uri,/^\/general\/test-photo\//);
 row.identityVerified=false;
 assert.equal(await photos.read(first.uri),null);
 const fallback=media.cover(rows,visit,Date.now(),new Set([first.uri]));
 assert.equal(fallback?.uri,second.url);
 assert.equal(fallback.credit,'Second artist · Second license');
 assert.equal(rows[0].displayImages.length,2);
 assert.equal(media.cover(rows,visit,Date.parse(second.validUntil)),null);
 row.identityVerified=true;
 const wrong={...binding,itemId:'venue:'+'b'.repeat(64)};
 for(const candidates of [[wrong],[binding,binding],[{...binding,identityVerified:false}],[{...binding,...stay}]]){
  assert.equal(photos.decorate(model,candidates)[0].displayImages.length,1);
 }
});

test('opening a program reads zero files and a requested candidate is read only once',async()=>{
 const {photos,model,row,visit,reads,candidates}=setup();
 const second={...row,imageId:'second-id',url:'https://example.org/second',attribution:'Other',sha256:'other-hash'};
 candidates.push(second);
 const rows=photos.decorate(model,[]);
 assert.deepEqual(reads,[]);
 assert.notEqual(rows[0].itemId,row.itemId);
 assert.doesNotMatch(JSON.stringify(rows),/secret|second-id|example\.org|other-hash|bytes/);
 const first=media.cover(rows,visit);
 const next=media.cover(rows,visit,Date.now(),new Set([first.uri]));
 assert.notEqual(next.uri,first.uri);
 assert.equal(next.credit,'Other · License');
 assert.equal((await photos.read(next.uri)).toString(),'rendered');
 assert.deepEqual(reads,[second.imageId]);
 candidates.pop();
 assert.equal(await photos.read(next.uri),null);
 assert.equal((await photos.read(first.uri)).toString(),'rendered');
});

test('one owner lookup per synchronous display, fresh checks on each side of conversion',async()=>{
 const {row,model}=setup();
 const lookups=[];
 const lookup=id=>{lookups.push(id);return row};
 const session={id:model.requestId,result:lookup,trips:{detail:lookup}};
 function current(owner,locator){
  return locator.tripId?owner.trips.get(locator.tripId):owner.result(locator.requestId);
 }
 const photos=photoSession(session,{},{
  describeOwnedTravelerAnswerBinaryMedia:(owner,locator)=>[current(owner,locator)],
  readOwnedTravelerAnswerBinaryCandidate:current
 },async()=>Buffer.from('ok'));
 photos.decorate({...model,id:null,revision:1},[]);
 const [visit]=photos.decorate(model,[]);
 assert.deepEqual(lookups,['request','trip']);
 await photos.read(visit.displayImages[0].url);
 assert.deepEqual(lookups,['request','trip','trip','trip']);
});
