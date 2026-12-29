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
 const readers={readTravelerAnswerBinaryMedia:()=>row,readOwnedTravelerAnswerBinaryMedia:(owner,locator)=>{
  assert.deepEqual(locator,{requestId:'request',tripId:'trip',revision:2,subject:visit});
  return owner.trips.get(locator.tripId);
 }};
 const session={id:'request',trips:{detail:()=>row}};
 const photos=photoSession(session,{},readers,async()=>Buffer.from('rendered'));
 const rows=photos.decorate(model,[{...visit,url:'secret'}]);
 assert.deepEqual(original,model);
 assert.equal(rows.length,2);
 assert.doesNotMatch(JSON.stringify(rows),/secret|digest|bytes/);
 const url=media.cover(rows,visit).uri;
 return {photos,rows,visit,stay,url,row,model};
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
