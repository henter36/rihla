import test from 'node:test';
import assert from 'node:assert/strict';
import {sessionTrips} from '../mobile/scripts/general-session-trips.mjs';
import {cover} from '../mobile/ui/visit-media.cjs';

const requestId='owned',hotel={groupId:'stay',optionId:'hotel'},visit={dayId:'day',visitId:'activity'};
const now=Date.parse('2027-01-01T00:00:00Z');
function binding(subject){
 const image={url:'https://photos.example.org/test.jpg',delivery:'remote_only',referrerPolicy:'no-referrer',
  validUntil:'2027-01-02T00:00:00Z',attribution:'Test artist',licenseLabel:'Synthetic license'};
 return {...subject,itemId:'venue:'+'a'.repeat(64),identityVerified:true,displayImages:[image]};
}
function operator(){
 const model={requestId,revision:1,status:'projected',review:{conflicts:[],unresolved:[]},
  view:{days:[{id:'day',schedule:[{id:'activity'}]}],lodging:[{id:'stay',options:[{id:'hotel'}]}],stops:[]}};
 const trip={...model,id:'saved',revision:2,readiness:'draft',bookingExecuted:false,canApprove:false};
 const result={travelerAnswer:model,review:{canSaveDraft:true}};
 const libraryIndex={rows:[binding(visit),binding(hotel)]};
 const host={id:requestId,libraryIndex,travelerAnswerMedia:(_view,index)=>index.rows,result:()=>result,recover:()=>({requestId,status:'completed',receipt:{receiptId:'test'}}),
  trips:{detail:()=>trip,list:()=>[trip],save:()=>({status:'saved',bookingExecuted:false,trip})}};
 return {host,result,trip,api:sessionTrips(host)};
}
test('native draft and reopened trip read only current request media without binding it to save',async()=>{
 const {api,result,host}=operator();
 const original=structuredClone(result.travelerAnswer);
 const first=await api.draft();
 assert.equal(first.activityMedia.length,2);
 for(const subject of [hotel,visit])assert.equal(cover(first.activityMedia,subject,now).credit,'Test artist · Synthetic license');
 host.libraryIndex.rows=[binding(visit)];
 await api.save({saveMode:'draft',baseRevision:1,acceptTentativeActivities:true});
 const saved=await api.model('saved');
 assert.equal(cover(saved.activityMedia,hotel,now),null);
 assert.ok(cover(saved.activityMedia,visit,now));
 assert.deepEqual(original,result.travelerAnswer);
 assert.deepEqual(saved.view,original.view);
});
test('untrusted answer fields and failed image lookups do not supply covers or block reading',async()=>{
 const {api,result,host}=operator();
 delete host.libraryIndex;
 result.travelerAnswer.activityMedia=[binding(visit)];
 assert.equal((await api.draft()).activityMedia,undefined);
 host.libraryIndex={};
 host.travelerAnswerMedia=()=>{throw new Error('library unavailable')};
 assert.equal((await api.model('saved')).activityMedia,undefined);
 assert.equal((await api.list()).trips.length,1);
});
test('a different branch, expired grant or ambiguous binding cannot illustrate a hotel or activity',()=>{
 for(const subject of [hotel,visit]){
  const row=binding(subject);
  assert.equal(cover([{...row,identityVerified:false}],subject,now),null);
  assert.equal(cover([row,row],subject,now),null);
  assert.equal(cover([row],subject,Date.parse(row.displayImages[0].validUntil)),null);
 }
 assert.equal(cover([binding(hotel)],{...hotel,optionId:'other'},now),null);
 assert.equal(cover([binding(visit)],{...visit,visitId:'replacement'},now),null);
});

test('a replacement with the same slot ID resolves against the new place and list does not query images',async()=>{
 const {api,host,trip}=operator();
 let calls=0;
 host.travelerAnswerMedia=view=>{
  calls++;
  const slot=view.days[0].schedule[0];
  const changed=slot.replacementOptionId==='idea';
  slot.title='must not mutate the trip';
  return changed?[]:[binding(visit)];
 };
 assert.ok((await api.model('saved')).activityMedia);
 trip.view.days[0].schedule[0].replacementOptionId='idea';
 assert.equal((await api.model('saved')).activityMedia,undefined);
 assert.equal(trip.view.days[0].schedule[0].title,undefined);
 await api.list();
 assert.equal(calls,2);
});

test('a failed cover yields to the next eligible photo on the same binding only',()=>{
 for(const subject of [hotel,visit]){
  const row=binding(subject);
  const [first]=row.displayImages;
  const second={...first,url:'https://photos.example.org/second.jpg',attribution:'Second artist',licenseLabel:'Second license'};
  row.displayImages.push({...first},{...second,validUntil:new Date(now).toISOString()},
   {...second,delivery:'unavailable'},{...second,attribution:''},second);
  const failed=new Set([first.url]);
  const other=binding(subject===hotel?visit:hotel);
  other.displayImages[0].url='https://photos.example.org/other.jpg';
  assert.deepEqual(cover([other,row],subject,now,failed),
   {uri:second.url,validUntil:second.validUntil,credit:'Second artist · Second license'});
  failed.add(second.url);
  assert.equal(cover([other,row],subject,now,failed),null);
  assert.equal(cover([row],subject,now).uri,first.url);
 }
});
