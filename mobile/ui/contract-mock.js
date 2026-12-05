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
 '/trips/trip-ist/model':require('../../contracts/examples/current/trip-model.json'),
};
export const PREVIEW_TODAY='2026-12-04';
// Sample candidate for the add-activity preview (discovery supplies real ones later).
export const PREVIEW_CANDIDATE={candidateId:null,title:'متحف الألعاب',place:'متحف الألعاب',duration:60,openingWindows:[]};
export function createContractMock(){
 let prefs={...examples['/me/preferences']};
 return {
  preview:true,
  async get(path){
   if(path==='/me/preferences')return prefs;
   if(!(path in examples))throw Object.assign(new Error('لا مثال لهذه النقطة في العقد'),{status:404});
   return JSON.parse(JSON.stringify(examples[path]));
  },
  async post(path,body){
   if(path==='/trips/trip-ist/placement-options'){
    if(!body?.candidate?.title)throw Object.assign(new Error('بيانات غير صالحة'),{status:400});
    return JSON.parse(JSON.stringify(examples[path]));
   }
   if(/^\/trips\/trip-ist\/placement-options\/[^/]+\/propose$/.test(path))return {id:'preview-proposal',baseRevision:body?.baseRevision??0,next:null,issues:[]};
   throw Object.assign(new Error('غير مدعوم في المعاينة'),{status:404});
  },
  async put(path,body){
   if(path!=='/me/preferences')throw Object.assign(new Error('غير مدعوم في المعاينة'),{status:405});
   if(body.revision!==prefs.revision)throw Object.assign(new Error('نسخة قديمة'),{status:409});
   prefs={...prefs,...body,revision:prefs.revision+1};return prefs;
  },
 };
}
