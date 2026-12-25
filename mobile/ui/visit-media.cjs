// Owner-supplied, reviewed media only. A link cited in a plan is not a photo.
function cover(media,day,visit){
 if(!Array.isArray(media))return null;
 const matches=media.filter(m=>m!=null&&m.dayId===day.id&&m.visitId===visit.id&&
  m.city===day.city&&m.placeName===visit.place?.name&&m.placeName&&m.placeVerified===true);
 if(matches.length!==1)return null;
 const [photo]=matches;
 if(photo.license?.display!==true||!photo.license.attribution?.trim()||!photo.alt?.trim())return null;
 if(typeof photo.uri!=='string'||!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(photo.uri))return null;
 return {uri:photo.uri,alt:photo.alt,credit:photo.license.attribution};
}
function visitMedia(journey,day,visit){
 const details=journey.modelDetails?.find(d=>d.dayId===day.id)?.entries.find(e=>e.visitId===visit.id);
 return {city:day.city,photo:cover(journey.activityMedia,day,visit),sources:details?.sources??[],lines:details?.lines??[]};
}
module.exports={cover,visitMedia};
