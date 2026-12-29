// Only the trusted host can bind a visit to a public catalog item. A model
// citation, place name or visit ID alone never authorizes an image lookup.
const item=/^(venue|session):[a-f0-9]{64}$/;
const nonempty=value=>typeof value==='string'&&value.trim()!=='';
function approved(image,now){
 if(image?.referrerPolicy!=='no-referrer')return false;
 if(!nonempty(image.attribution)||!nonempty(image.licenseLabel))return false;
 const expires=Date.parse(image.validUntil);
 if(!Number.isFinite(expires)||expires<=now)return false;
 if(image.delivery==='test_local')return typeof image.url==='string'&&
  /^\/general\/test-photo\/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(image.url);
 if(image.delivery!=='remote_only')return false;
 try{
  const url=new URL(image.url);
  return url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash;
 }catch{return false}
}
function cover(media,subject,now=Date.now(),failed=null){
 if(!Array.isArray(media))return null;
 const matches=media.filter(m=>{
  if(!m)return false;
  if(subject.groupId&&subject.optionId)return m.groupId===subject.groupId&&m.optionId===subject.optionId&&!m.visitId;
  return subject.dayId&&subject.visitId&&m.dayId===subject.dayId&&m.visitId===subject.visitId&&!m.optionId;
 });
 if(matches.length!==1)return null;
 const [binding]=matches;
 if(binding.identityVerified!==true||!item.test(binding.itemId)||!Array.isArray(binding.displayImages))return null;
 const image=binding.displayImages.find(row=>approved(row,now)&&!failed?.has(row.url));
 if(!image)return null;
 return {uri:image.url,validUntil:image.validUntil,credit:image.attribution+' · '+image.licenseLabel};
}
function visitMedia(journey,day,visit){
 const details=journey.modelDetails?.find(d=>d.dayId===day.id)?.entries.find(e=>e.visitId===visit.id);
 return {title:visit.title,city:day.city,zone:day.zone,place:visit.place?.name,address:visit.place?.address,dayId:day.id,visitId:visit.id,sources:details?.sources??[],lines:details?.lines??[]};
}
module.exports={cover,visitMedia};
