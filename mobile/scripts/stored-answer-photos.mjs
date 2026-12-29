// Local test operator only. Never persist these handles in a trip or answer.
import {randomUUID,randomBytes} from 'node:crypto';

function* subjects(view){
 for(const day of view.days){
  for(const entry of [...day.schedule,...day.optionalIdeas]){
   if(entry.place&&['activity','meal'].includes(entry.kind))yield {dayId:day.id,visitId:entry.id};
  }
 }
 for(const group of view.lodging){
  for(const option of group.options)yield {groupId:group.id,optionId:option.id};
 }
}
function key(row){
 return JSON.stringify(row.dayId?[row.dayId,row.visitId,'visit']:[row.groupId,row.optionId,'stay']);
}
function alternatives(remote,subject,stored){
 const matches=remote.filter(candidate=>key(candidate)===key(subject));
 if(matches.length!==1)return [];
 const [binding]=matches;
 if(binding.identityVerified!==true||!stored.some(row=>row.itemId===binding.itemId)||!Array.isArray(binding.displayImages))return [];
 if(subject.dayId?binding.groupId||binding.optionId:binding.dayId||binding.visitId)return [];
 const seen=new Set(stored.map(row=>row.url));
 return binding.displayImages.filter(image=>{
  if(image?.delivery!=='remote_only'||seen.has(image.url))return false;
  seen.add(image.url);
  return true;
 }).map(({url,delivery,referrerPolicy,attribution,licenseLabel,validUntil})=>
  ({url,delivery,referrerPolicy,attribution,licenseLabel,validUntil}));
}
function signature(row){
 const expiry=Date.parse(row?.validUntil);
 if(!Number.isFinite(expiry)||expiry<=Date.now())return null;
 if(row.identityVerified!==true||!row.imageId||!row.sha256)return null;
 return JSON.stringify([row.itemId,row.imageId,row.sha256,row.mimeType,row.attribution,row.licenseLabel,row.validUntil]);
}
function issue(next,locator,row){
 const url='/general/test-photo/'+randomUUID();
 next.set(url,{locator,imageId:row.imageId,expected:signature(row)});
 const {attribution,licenseLabel,validUntil}=row;
 return {delivery:'test_local',url,referrerPolicy:'no-referrer',attribution,licenseLabel,validUntil};
}
// Scope this lookup to one synchronous decoration. Never reuse it for GET.
function oncePerId(read){
 const results=new Map();
 return id=>{
  if(!results.has(id))results.set(id,read(id));
  return results.get(id);
 };
}
export function photoSession(session,index,readers,render){
 const owner={result:session.result,trips:{get:session.trips.detail}};
 const handles=new Map();
 function decorate(model,remote){
  const {requestId,revision,id}=model;
  if(!id&&requestId!==session.id)return remote;
  const snapshot={result:oncePerId(owner.result),trips:{get:oncePerId(owner.trips.get)}};
  const local=new Map();
  const next=new Map();
  for(const subject of subjects(model.view)){
   const locator={requestId,revision,subject,...(id?{tripId:id}:{})};
   const stored=readers.describeOwnedTravelerAnswerBinaryMedia(snapshot,locator,index).filter(row=>signature(row));
   if(!stored.length)continue;
   // The browser needs a binding in the public venue format, not a catalog key.
   const itemId='venue:'+randomBytes(32).toString('hex');
   const displayImages=stored.map(row=>issue(next,locator,row));
   displayImages.push(...alternatives(remote,subject,stored));
   local.set(key(subject),{...subject,itemId,identityVerified:true,displayImages});
  }
  // One active program per local window. Replacing it retires previous links.
  handles.clear();
  for(const [url,value] of next)handles.set(url,value);
  return [...local.values(),...remote.filter(row=>!local.has(key(row)))];
 }
 async function read(url){
  const handle=handles.get(url);
  if(!handle)return null;
  const {locator,imageId,expected}=handle;
  try{
   const row=readers.readOwnedTravelerAnswerBinaryCandidate(owner,locator,index,imageId);
   if(signature(row)!==expected)return null;
   const png=await render(row.bytes,row.mimeType);
   if(!png||handles.get(url)!==handle)return null;
   const current=readers.describeOwnedTravelerAnswerBinaryMedia(owner,locator,index);
   return current.some(candidate=>signature(candidate)===expected)?png:null;
  }catch{return null}
 }
 return {decorate,read};
}
export async function openStoredPhotos(session,index){
 if(typeof index?.describeVenueBinaryMedia!=='function'||typeof index.readVenueBinaryCandidate!=='function')return null;
 try{
  const readers=await import('../../server/reference-traveler-answer-media.mjs');
  const {default:sharp}=await import('sharp');
  return photoSession(session,index,readers,async(bytes,mime)=>{
   const raster=sharp(bytes,{failOn:'warning'});
   const {format}=await raster.metadata();
   if(!['jpeg','png','gif','webp'].includes(format)||mime!=='image/'+format)return null;
   return raster.rotate().resize({width:1080,height:1080,fit:'inside',withoutEnlargement:true}).png().toBuffer();
  });
 }catch{return null} // Optional test dependencies. Text remains usable.
}
