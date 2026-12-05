// Preview data source backed by contracts/examples/proposed. Replaced by real
// requests once core implements the endpoints (same shapes, see openapi.yaml).
const examples={
 '/me/trips':require('../../contracts/examples/proposed/me-trips.json'),
 '/trips/trip-ist/actions':require('../../contracts/examples/proposed/trip-actions.json'),
 '/trips/trip-ist/now':require('../../contracts/examples/proposed/now-before.json'),
 '/me/preferences':require('../../contracts/examples/proposed/preferences.json'),
 '/me/booking-inbox':require('../../contracts/examples/proposed/booking-inbox.json'),
 // current endpoint; example generated from the real server (see contracts/examples/current)
 '/trips/trip-ist/activities/a-cistern/offers':require('../../contracts/examples/proposed/activity-offers.json'),
 '/trips/trip-ist/placement-options':require('../../contracts/examples/proposed/placement-options.json'),
 '/trips/trip-ist/wishlist':require('../../contracts/examples/proposed/wishlist.json'),
 '/trips/trip-ist/model':require('../../contracts/examples/current/trip-model.json'),
};
export const PREVIEW_TODAY='2026-12-04';
// Sample candidate for the add-activity preview (discovery supplies real ones later).
export const PREVIEW_CANDIDATE={candidateId:null,title:'متحف الألعاب',place:'متحف الألعاب',duration:60,openingWindows:[]};
export function createContractMock(){
 let prefs={...examples['/me/preferences']};
 let wishlist=JSON.parse(JSON.stringify(examples['/trips/trip-ist/wishlist']));
 const conflict=()=>Object.assign(new Error('نسخة قديمة'),{status:409});
 return {
  preview:true,
  async get(path){
   if(path==='/me/preferences')return prefs;
   if(path==='/trips/trip-ist/wishlist')return JSON.parse(JSON.stringify(wishlist));
   if(!(path in examples))throw Object.assign(new Error('لا مثال لهذه النقطة في العقد'),{status:404});
   return JSON.parse(JSON.stringify(examples[path]));
  },
  async post(path,body){
   if(path==='/trips/trip-ist/wishlist'){
    if(body?.baseRevision!==wishlist.revision)throw conflict();
    const it=body.item;
    if(wishlist.items.some(i=>i.title===it.title&&i.place===it.place))throw conflict();
    wishlist={...wishlist,revision:wishlist.revision+1,items:[...wishlist.items,{id:'w-'+(wishlist.revision+1),duration:null,candidateId:null,note:null,source:'manual',...it,addedAt:new Date().toISOString()}]};
    return JSON.parse(JSON.stringify(wishlist));
   }
   if(path==='/trips/trip-ist/placement-options'){
    if(!body?.candidate?.title)throw Object.assign(new Error('بيانات غير صالحة'),{status:400});
    return JSON.parse(JSON.stringify(examples[path]));
   }
   if(/^\/trips\/trip-ist\/placement-options\/[^/]+\/propose$/.test(path))return {id:'preview-proposal',baseRevision:body?.baseRevision??0,next:null,issues:[]};
   throw Object.assign(new Error('غير مدعوم في المعاينة'),{status:404});
  },
  async delete(path){
   const m=/^\/trips\/trip-ist\/wishlist\/([^/?]+)\?baseRevision=(\d+)$/.exec(path);
   if(!m)throw Object.assign(new Error('غير مدعوم في المعاينة'),{status:404});
   if(Number(m[2])!==wishlist.revision)throw conflict();
   wishlist={...wishlist,revision:wishlist.revision+1,items:wishlist.items.filter(i=>i.id!==decodeURIComponent(m[1]))};
   return JSON.parse(JSON.stringify(wishlist));
  },
  async put(path,body){
   if(path!=='/me/preferences')throw Object.assign(new Error('غير مدعوم في المعاينة'),{status:405});
   if(body.revision!==prefs.revision)throw Object.assign(new Error('نسخة قديمة'),{status:409});
   prefs={...prefs,...body,revision:prefs.revision+1};return prefs;
  },
 };
}
