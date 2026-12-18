// Preview data source backed by contracts/examples/proposed. Replaced by real
// requests once core implements the endpoints (same shapes, see openapi.yaml).
const examples={
 '/me/trips':require('../../contracts/examples/proposed/me-trips.json'),
 '/trips/trip-ist/actions':require('../../contracts/examples/proposed/trip-actions.json'),
 '/trips/trip-ist/now':require('../../contracts/examples/proposed/now-before.json'),
 '/me/preferences':require('../../contracts/examples/proposed/preferences.json'),
 '/me/booking-inbox':require('../../contracts/examples/proposed/booking-inbox.json'),
 '/trips/trip-ist/gaps':require('../../contracts/examples/proposed/trip-gaps.json'),
 '/me/mail-connections/start':require('../../contracts/examples/proposed/mail-connection-start.json'),
 // current endpoint; example generated from the real server (see contracts/examples/current)
 '/trips/trip-ist/activities/a-cistern/offers':require('../../contracts/examples/proposed/activity-offers.json'),
 '/trips/trip-ist/placement-options':require('../../contracts/examples/proposed/placement-options.json'),
 '/trips/trip-ist/wishlist':require('../../contracts/examples/proposed/wishlist.json'),
 // #39: sample album for one activity only; others have none (honest empty state).
 '/trips/trip-ist/activities/a-cistern/album':require('../../contracts/examples/proposed/activity-album.json'),
 '/me/privacy':require('../../contracts/examples/proposed/privacy.json'),
 '/me/privacy/export':require('../../contracts/examples/proposed/privacy-export.json'),
 '/trips/trip-ist/model':require('../../contracts/examples/current/trip-model.json'),
};
export const PREVIEW_TODAY='2026-12-04';
// Sample candidate for the add-activity preview (discovery supplies real ones later).
const clone=x=>JSON.parse(JSON.stringify(x));
const prc=require('./preview-recheck.cjs');
const {createWishlistPlacementPreview}=require('./preview-wishlist-placement.cjs');
const pe=require('./preview-edits.cjs');
const {createBookingPreview}=require('./preview-booking.cjs');
const {createLodgingPreview}=require('./preview-lodging.cjs');
const {createJobPreview}=require('./preview-generation-job.cjs');
const {createReturnPlanPreview}=require('./preview-return-plan.cjs');
const {createFixedPreview}=require('./preview-fixed.cjs');
const pa=require('./preview-association.cjs');
const BOOKING_REQUESTS=require('../../contracts/examples/proposed/booking-requests.json');
const BOOKING_MESSAGES=require('../../contracts/examples/proposed/booking-request-messages.json');
const EDIT_EXAMPLE=require('../../contracts/examples/current/edit-remove.json');
const SAVED_EXAMPLE=require('../../contracts/examples/current/edit-route-saved.json');
// Move/remove (#35) with route review (#16) against the preview trip; nothing changes before route-approve.
function editPost(state,path,body){
 if(path==='/places/preview')return pe.places(body);
 if(path==='/trips/trip-ist/edit-preview'){
  const r=pe.preview(state.model,body);
  if(r.conflict)return r.conflict;
  if(r.needs)return r.needs;
  const id='preview-edit-'+(++state.seq),next=pe.apply(state.model,r.change,r.add);
  state.proposals[id]={next,tpl:pe.template(next,'trip-ist',state.saved,r.affected)};
  return {status:'edit_preview',id,proposal:EDIT_EXAMPLE.proposal,model:clone(r.add?next:state.model),changes:[r.change],affectedDays:r.affected,issues:[],routeRequests:0,canApprove:false,saved:false,routeReviewRequired:true,note:pe.NOTE};
 }
 if(path==='/trips/trip-ist/proposals')return recheckProposal(state,body);
 const m=/^\/trips\/trip-ist\/proposals\/([^/]+)\/(route-review|route-approve)$/.exec(path);
 const pr=m&&state.proposals[m[1]];
 if(!pr)return undefined;
 if(m[2]==='route-review'){
  const result=pe.review(body,pr.tpl);
  if(result.status!=='route_review_ready')throw Object.assign(fail(422,'لا يمكن الاعتماد'),{body:result});
  pr.reviewId=result.reviewId;pr.selection=body;return result;
 }
 if(body?.reviewId!==pr.reviewId)throw Object.assign(fail(409,'انتهت المراجعة'),{code:'ROUTE_REVIEW_EXPIRED'});
 state.model=pr.next;state.saved=pe.remember(state.saved,pr.selection);state.proposals={};
 return {...clone(SAVED_EXAMPLE)};
}
const fail=(status,message)=>Object.assign(new Error(message),{status});
// «أعد حساب التنقل» (#311): only the no-op delay is mirrored (preview-recheck.cjs).
function recheckProposal(state,body){
 const r=prc.propose(state.model,state.saved,body,++state.seq);
 state.proposals[r.id]=r.stored;
 return r.result;
}
// «رحلة جديدة» (#34) in preview: one draft at a time; approval replaces the sample trip's program.
let seq=0;// preview ids only; the real server issues request ids
const uuid=()=>`00000000-0000-4000-8000-${String(++seq).padStart(12,'0')}`;
const MAIL=/^\/me\/mail-connections\/(gmail|outlook)$/;
function mailLink(mail,path){
 const m=MAIL.exec(path);
 if(!m)return undefined;
 const c={provider:m[1],status:'connected',account:`m•••@${m[1]}.com`,mode:'testing',lastSyncAt:new Date().toISOString(),scope:'read_only_travel'};
 mail.inbox={...mail.inbox,connections:[...(mail.inbox.connections??[]).filter(x=>x.provider!==m[1]),c]};
 return clone(examples['/me/mail-connections/start']);
}
// «راجعه واربطه برحلة» (#220) in preview: trips that overlap the booking's dates.
const REVIEW=/^\/me\/booking-inbox\/([^/]+)\/review$/;
const TOKEN='a'.repeat(64);
function bookingReview(mail,trips,path){
 const m=REVIEW.exec(path);
 if(!m)return undefined;
 const item=mail.inbox.items.find(i=>i.id===decodeURIComponent(m[1]));
 if(!item||item.status!=='pending_link'||!item.extracted||item.reportedState==='reported_cancelled')throw fail(409,'غير مؤهل للمراجعة');
 const e=item.extracted,end=e.endDate??e.startDate;
 const fit=trips.trips.filter(t=>t.startDate&&t.endDate&&e.startDate<=t.endDate&&end>=t.startDate).map(t=>({id:t.id,destination:t.destination,startDate:t.startDate,endDate:t.endDate,revision:2}));
 return {item:clone(item),reviewToken:TOKEN,boundTripId:null,trips:fit};
}
function bookingConfirm(mail,path,body){
 const m=REVIEW.exec(path);
 if(!m)return undefined;
 if(body?.reviewToken!==TOKEN||body.confirm!==true||body.baseRevision!==2)throw fail(409,'تغيّر الحجز أو الرحلة');
 const id=decodeURIComponent(m[1]);
 const item=mail.inbox.items.find(i=>i.id===id);
 if(!item)throw fail(404,'غير موجود');
 const out={...item,status:'linked',tripSuggestion:null,review:{state:'user_confirmed',tripId:body.tripId,reviewedAt:new Date().toISOString()}};
 mail.inbox={...mail.inbox,items:mail.inbox.items.map(i=>i.id===id?out:i)};
 return clone(out);
}
function mailUnlink(mail,path){
 const m=MAIL.exec(path);
 if(!m)return undefined;
 mail.inbox={...mail.inbox,connections:(mail.inbox.connections??[]).map(x=>x.provider===m[1]?{...x,status:'disconnected',lastSyncAt:null}:x)};
 return clone(mail.inbox);
}
function itineraryGet(gen,path){
 const m=/^\/itineraries\/([^/]+)(\/route-review)?$/.exec(path);
 const g=m&&gen.drafts[decodeURIComponent(m[1])];
 if(!g)return undefined;
 if(!m[2])return clone(g.draft);
 g.tpl=pe.template(g.draft.model,'trip-ist',{},null);
 return clone(g.tpl);
}
// Draft edits (#34): preview keeps one pending change; accept bumps the draft revision.
function draftEditPost(g,kind,body){
 if(kind==='edit-preview'){
  const {result,next}=pe.draftEdit(g.draft,body);
  if(!next)return result;
  const editId=`00000000-0000-4000-9000-${String(++seq).padStart(12,'0')}`;
  g.pending={editId,next};g.tpl=null;
  return {...result,editId};
 }
 if(body?.editId!==g.pending?.editId||body.baseRevision!==g.draft.trip.revision)throw Object.assign(fail(409,'تغيّرت المسودة؛ أعد المعاينة'),{code:'GENERATION_EDIT_STALE'});
 g.draft=pe.wrapDraft({...g.pending.next,revision:g.draft.trip.revision+1},g.input);g.pending=null;
 return clone(g.draft);
}
function itineraryPost(gen,edits,trips,path,body){
 if(path==='/itineraries/generate'){
  if(body?.consent!==true||!body.requestId)throw fail(400,'بيانات غير صالحة');
  gen.drafts[body.requestId]={draft:pe.generatedDraft(body,edits.model),input:body};
  return clone(gen.drafts[body.requestId].draft);
 }
 const m=/^\/itineraries\/([^/]+)\/(route-review|approve|edit-preview|edit-accept)$/.exec(path);
 const g=m&&gen.drafts[decodeURIComponent(m[1])];
 if(!g)return undefined;
 if(m[2].startsWith('edit-'))return draftEditPost(g,m[2],body);
 if(m[2]==='route-review'){
  const result=pe.review(body,g.tpl);
  if(result.status!=='route_review_ready')throw Object.assign(fail(422,'لا يمكن الاعتماد'),{body:result});
  g.reviewId=result.reviewId;g.selection=body;return result;
 }
 if(body?.reviewId!==g.reviewId||body.acceptTentativeActivities!==true)throw Object.assign(fail(409,'انتهت المراجعة'),{code:'ROUTE_REVIEW_EXPIRED'});
 edits.model={...g.draft.model,id:'trip-ist'};edits.saved=pe.remember({},g.selection);edits.proposals={};
 const t=trips.trips.find(x=>x.id==='trip-ist');
 if(t)Object.assign(t,{destination:g.input.destination,startDate:g.input.startDate,endDate:g.input.endDate,zone:g.input.planning.zone});
 delete gen.drafts[m[1]];
 return {status:'itinerary_saved',trip:{...clone(g.draft.trip),id:'trip-ist',revision:2},routeEvidencePersisted:false,routeRecheckRequired:true,bookingExecuted:false,availabilityConfirmed:false,note:'معاينة: حُفظ البرنامج مكان الرحلة التجريبية.'};
}
// Privacy (proposed, #30): revoke one integration; one open request per kind.
function privacyPost(state,path,body){
 if(body?.confirm!==true)throw fail(400,'بيانات غير صالحة');
 const m=/^\/me\/privacy\/integrations\/([^/]+)\/revoke$/.exec(path);
 if(m){
  const i=state.integrations.find(x=>x.id===decodeURIComponent(m[1]));
  if(!i)throw fail(404,'تكامل غير موجود');
  if(i.status!=='active'||!i.revocable)throw fail(409,'مسحوب مسبقًا');
  i.status='revoked';i.grantedAt=null;return clone(state);
 }
 const c=/^\/me\/privacy\/requests\/([^/]+)\/cancel$/.exec(path);
 if(c){
  const r=state.requests.find(x=>x.id===decodeURIComponent(c[1]));
  if(!r)throw fail(404,'طلب غير موجود');
  if(!r.canCancel)throw fail(409,'لا يمكن إلغاؤه');
  Object.assign(r,{status:'cancelled',canCancel:false,executeAfter:null,updatedAt:new Date().toISOString()});
  return clone(state);
 }
 if(!['export','delete'].includes(body.kind))throw fail(400,'بيانات غير صالحة');
 if(state.requests.some(r=>r.kind===body.kind&&['received','in_progress'].includes(r.status)))throw fail(409,'طلب مفتوح');
 // Owner decisions (#30): delete runs after 7 days unless cancelled; export is ready to download for 7 days.
 const t=Date.now(),now=new Date(t).toISOString(),week=new Date(t+7*864e5).toISOString();
 const request=body.kind==='delete'
  ?{status:'received',note:null,executeAfter:week,downloadUntil:null,canCancel:true}
  :{status:'completed',note:'نسختك جاهزة للتنزيل من هنا.',executeAfter:null,downloadUntil:week,canCancel:false};
 state.requests.push({id:'pr-'+(state.requests.length+1),kind:body.kind,createdAt:now,updatedAt:now,...request});
 return clone(state);
}
// «أين نضعه؟» → اقتراح يمر بمراجعة الانتقالات نفسها ثم route-approve (لا حفظ قبلها).
function proposePlacement(state,optionId,body){
 const hit=state.placements[optionId];
 if(!hit||body?.baseRevision!==state.model.revision)throw fail(409,'الخيار منتهي أو قديم');
 const {option,candidate}=hit;
 const change={kind:'add',activityId:`wish-preview-${++state.seq}`,from:null,to:{dayId:option.dayId,start:option.start,duration:option.end-option.start},provenance:'user_added'};
 const next=pe.apply(state.model,change,{title:candidate.title,place:candidate.place});
 const id='preview-place-'+state.seq;
 state.proposals[id]={next,tpl:pe.template(next,'trip-ist',state.saved,[option.dayId])};
 state.placements={};
 return {id,baseRevision:state.model.revision,next:EDIT_EXAMPLE.proposal.next,issues:[],affected:[option.dayId],requiresRouteReview:true,impact:option.impact};
}
// Sample descriptions for two activities so the card shows both states; labelled as sample text.
const PREVIEW_SUMMARIES={
 'a-cistern':'خزان مياه بيزنطي تحت الأرض تحمله مئات الأعمدة، بإضاءة خافتة وممرات فوق الماء. (نص تجريبي للمعاينة)',
 'a-hagia':'كنيسة ثم جامع ثم متحف ثم جامع، بقبة من القرن السادس. (نص تجريبي للمعاينة)',
};
function withPreviewSummaries(model){
 for(const d of model.days)for(const i of d.items){
  if(PREVIEW_SUMMARIES[i.activityId])i.summary={text:PREVIEW_SUMMARIES[i.activityId],sourceId:null};
 }
 return model;
}
export function createContractMock(){
 const privacy=clone(examples['/me/privacy']);
 const model0=withPreviewSummaries(clone(examples['/trips/trip-ist/model']));
 const edits={model:model0,proposals:{},seq:0,saved:pe.seedSaved(model0),placements:{}};
 let prefs={...examples['/me/preferences']};
 const gen={drafts:{}},trips=clone(examples['/me/trips']);
 const mail={inbox:pa.seedAssociations(clone(examples['/me/booking-inbox']))};// #401 one auto-linked lodging// mail connections (#184): preview links instantly, no provider page
 let wishlist=JSON.parse(JSON.stringify(examples['/trips/trip-ist/wishlist']));
 // #605: «جد له وقتًا» by wishlist id, and route-approve with a receipt (contract #682).
 const wishPlace=createWishlistPlacementPreview({getModel:()=>edits.model,setModel:m=>{edits.model=m},getWishlist:()=>wishlist,setWishlist:w=>{wishlist=w},apply:pe.apply});
 const bookings=createBookingPreview(BOOKING_REQUESTS,()=>edits.model.revision,BOOKING_MESSAGES);// #196
 const lodging=createLodgingPreview(()=>edits.model,m=>{edits.model=m});// #308
 const fixed=createFixedPreview(()=>edits.model,m=>{edits.model=m});// #309
 const returnPlan=createReturnPlanPreview(()=>edits.model);// #383
 const jobs=createJobPreview(body=>{gen.drafts[body.requestId]={draft:pe.generatedDraft(body,edits.model),input:body}});// #320
 const conflict=()=>Object.assign(new Error('نسخة قديمة'),{status:409});
 return {
  preview:true,
  wishSearch:require('./preview-wish-search.cjs').createWishSearch(()=>wishlist,w=>{wishlist=w}),
  async get(path){
   // Mutable preview state by exact path; everything else falls through to the examples.
   const live={'/me/preferences':()=>prefs,'/me/booking-inbox':()=>clone(mail.inbox),'/me/privacy':()=>clone(privacy),
    '/trips/trip-ist/model':()=>clone(edits.model),'/me/trips':()=>clone(trips),'/itineraries/request-id':()=>({requestId:uuid()}),
    '/trips/trip-ist/wishlist':()=>clone(wishlist)}[path];
   if(live)return live();
   const breq=bookings.get(path);
   if(breq!==undefined)return breq;
   const assoc=pa.read(mail.inbox,path,TOKEN);
   if(assoc!==undefined)return assoc;
   const br=bookingReview(mail,trips,path);
   if(br!==undefined)return br;
   const ex=/^\/me\/privacy\/requests\/([^/]+)\/export$/.exec(path);
   if(ex){
    const r=privacy.requests.find(x=>x.id===decodeURIComponent(ex[1])&&x.kind==='export'&&x.status==='completed');
    if(!r)throw fail(404,'غير موجود');
    if(Date.parse(r.downloadUntil)<=Date.now())throw fail(410,'انتهت مدة التنزيل');
    return {...clone(examples['/me/privacy/export']),generatedAt:r.updatedAt,privacyRequests:clone(privacy.requests)};
   }
   const job=/^\/itineraries\/jobs\/([^/]+)$/.exec(path);
   if(job)return jobs.status(decodeURIComponent(job[1]));
   const it=itineraryGet(gen,path);
   if(it!==undefined)return it;
   const tm=/^\/trips\/trip-ist\/proposals\/([^/]+)\/route-review$/.exec(path);
   if(tm&&edits.proposals[tm[1]])return clone(edits.proposals[tm[1]].tpl);
   if(!(path in examples))throw Object.assign(new Error('لا مثال لهذه النقطة في العقد'),{status:404});
   return JSON.parse(JSON.stringify(examples[path]));
  },
  async post(path,body){
   if(path.startsWith('/me/privacy/'))return privacyPost(privacy,path,body);
   if(path==='/itineraries/jobs')return jobs.accept(body);
   if(path==='/trips/trip-ist/return-plan-preview')return returnPlan(body);
   const unlinked=pa.unlink(mail.inbox,path,body,TOKEN);
   if(unlinked!==undefined){mail.inbox=unlinked.inbox;return unlinked.receipt}
   const mailed=lodging.post(path,body)??fixed.post(path,body)??bookings.post(path,body)??bookingConfirm(mail,path,body)??mailLink(mail,path);
   if(mailed!==undefined)return mailed;
   const created=itineraryPost(gen,edits,trips,path,body);
   if(created!==undefined)return created;
   const wa=/^\/trips\/trip-ist\/proposals\/([^/]+)\/route-approve$/.exec(path);
   if(wa&&body&&'requestId' in body){
    const pr=edits.proposals[wa[1]];
    const live=pr&&body.reviewId===pr.reviewId?pr:null;
    const reply=wishPlace.approve(wa[1],body,live,clone(SAVED_EXAMPLE));
    if(live){edits.saved=pe.remember(edits.saved,live.selection);edits.proposals={}}
    return reply;
   }
   const edited=editPost(edits,path,body);
   if(edited!==undefined)return edited;
   if(path==='/trips/trip-ist/wishlist'){
    if(body?.baseRevision!==wishlist.revision)throw conflict();
    const it=body.item;
    if(wishlist.items.some(i=>i.title===it.title&&i.place===it.place))throw conflict();
    wishlist={...wishlist,revision:wishlist.revision+1,items:[...wishlist.items,{id:'w-'+(wishlist.revision+1),duration:null,candidateId:null,note:null,source:'manual',...it,addedAt:new Date().toISOString()}]};
    return JSON.parse(JSON.stringify(wishlist));
   }
   if(path==='/trips/trip-ist/placement-options'&&body&&'wishlistItemId' in body)return wishPlace.options(body);
   if(path==='/trips/trip-ist/placement-options'){
    if(!body?.candidate?.title)throw Object.assign(new Error('بيانات غير صالحة'),{status:400});
    const result=pe.placementOptions(edits.model,body.candidate);
    for(const o of result.options)edits.placements[o.optionId]={option:o,candidate:body.candidate};
    return result;
   }
   const prop=/^\/trips\/trip-ist\/placement-options\/([^/]+)\/propose$/.exec(path);
   if(prop){
    const id=decodeURIComponent(prop[1]);
    const fromWish=wishPlace.propose(id,body,(pid,p)=>{edits.proposals[pid]={next:p.next,tpl:pe.template(p.next,'trip-ist',edits.saved,[p.dayId]),wishlistItemId:p.wishlistItemId}});
    return fromWish??proposePlacement(edits,id,body);
   }
   throw Object.assign(new Error('غير مدعوم في المعاينة'),{status:404});
  },
  async delete(path){
   const unlinked=mailUnlink(mail,path);
   if(unlinked!==undefined)return unlinked;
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
