import {applyReviewedBookingPolicies} from './reviewed-booking-policy.mjs';
import {wishlistRevision} from './wishlist.mjs';
import {applyCurrentRouteEvidence} from './current-route-evidence.mjs';
import {createPlacementOptions} from './placement-options.mjs';
import {configuredPartnerOffers,partnerBookingStates} from './partner-offers.mjs';
import {travelerReadModel,travelerSummaries} from './traveler-read-model.mjs';
import {createActiveReplans} from './active-replans.mjs';
import {previewPrivateEdit} from './private-edits.mjs';
import {createItineraryGeneration} from './itinerary-generation.mjs';
import {nearbyDiscovery} from './nearby-discovery.mjs';
import {previewBookingChange} from './booking-change.mjs';
import {matchBookingActivities} from './booking-match.mjs';
import {previewLodgingPlan} from './lodging-plan.mjs';
import {createRouteReviews,needsRouteReview,LONG_TRIP_ROUTE_BUDGET} from './route-review.mjs';
import {openOperations,operationsPath,httpOperation,classifyFailure,safeRecord,traceContext} from './operations.mjs';
import {performance} from 'node:perf_hooks';
import {usageStatus} from './provider-usage.mjs';
import http from 'node:http';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {assess,propose,approve,importBooking} from '../core/dist/engine.js';
import {openStore} from './store.mjs';
import {discover,computeRoute,searchPlaces,ProviderError} from './providers.mjs';
import * as v from './validate.mjs';
import {researchActivities} from './research-plan.mjs';

async function body(req){
  let size=0;
  const chunks=[];
  for await(const c of req){
    size+=c.length;
    if(size>262144){
      throw Object.assign(new Error('الطلب كبير'),{status:413});
    }
    chunks.push(c);
  }
  try{
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  catch{
    throw Object.assign(new Error('JSON غير صالح'),{status:400});
  }
}
const err=(status,message)=>Object.assign(new Error(message),{status});

async function runRoutes(routes,ctx) {
  for (const [matches,handle] of routes) {
    if (matches(ctx)&&await handle(ctx)) {
      return true;
    }
  }
  return false;
}
const itineraryRoutes=[
  [({req,u})=>req.method==='GET'&&u.pathname==='/itineraries/request-id', async ({send})=>{
    return send(200,{requestId:randomUUID()});
  }],
  [({req,u})=>req.method==='POST'&&u.pathname==='/itineraries/generate', async ({req,send,generation})=>{
    return send(200,await generation.generate(await body(req)));
  }]
];

async function handleReview(req,send,template,preview) {
  if (req.method==='GET') {
    return send(200,await template());
  }
  if (req.method==='POST') {
    const result=await preview(await body(req));
    return send(result.canApprove?200:422,result);
  }
  return false;
}
const draftRoutes=[
  [({req,p})=>req.method==='GET'&&p.length===2, async ({p,send,generation})=>{
    await generation.waitForPreparation(p[1]);
    return send(200,generation.read(p[1]));
  }],
  [({req,p})=>req.method==='GET'&&p.length===3&&p[2]==='alternatives', async ({p,send,generation})=>{
    return send(200,generation.alternatives(p[1]));
  }],
  [({p})=>p[2]==='route-review'&&p.length===3, ({req,p,send,generation})=>
    handleReview(req,send,async()=>{await generation.waitForPreparation(p[1]);return generation.template(p[1])},input=>generation.review(p[1],input))],
  [({req,p})=>req.method==='POST'&&p[2]==='edit-preview'&&p.length===3, async ({req,p,send,generation})=>{
    return send(200,await generation.editPreview(p[1],await body(req)));
  }],
  [({req,p})=>req.method==='POST'&&p[2]==='edit-accept'&&p.length===3, async ({req,p,send,generation})=>{
    return send(200,generation.editAccept(p[1],await body(req)));
  }],
  [({req,p})=>req.method==='POST'&&p[2]==='approve'&&p.length===3, async ({req,p,send,generation})=>{
    return send(201,generation.approve(p[1],await body(req)));
  }]
];

const collectionRoutes=[
  [({req,u})=>req.method==='GET'&&u.pathname==='/me/preferences', ({send,store})=>send(200,store.getPreferences())],
  [({req,u})=>req.method==='PUT'&&u.pathname==='/me/preferences', async ({req,send,store})=>send(200,store.replacePreferences(await body(req)))],
  [({req,u})=>req.method==='GET'&&u.pathname==='/me/trips', ({send,store,planningClock})=>send(200,travelerSummaries(store,{now:planningClock()}))],
  [({req,u})=>req.method==='GET'&&u.pathname==='/usage', async ({send,env})=>{
    return send(200,usageStatus(env));
  }],
  [({req,u})=>req.method==='GET'&&u.pathname==='/trips', async ({send,store})=>{
    return send(200,store.list());
  }],
  [({req,u})=>req.method==='POST'&&u.pathname==='/trips', async ({req,send,store})=>{
    const t=v.newTrip(await body(req),randomUUID());
    store.create(t);
    return send(201,{trip:t,issues:assess(t)});
  }]
];

const researchRoutes=[
  [({req,u})=>req.method==='POST'&&u.pathname==='/research', async ({req,send,env,fetcher,recommendationGate})=>{
    if(recommendationGate){
      return send(409,{error:'STRUCTURED_RESEARCH_REQUIRED',message:'استخدم البحث المنظم لتطبيق قرارات الاستبعاد'});
    }
    return send(200,await discover(v.research(await body(req)),{env,fetcher}));
  }],
  [({req,u})=>req.method==='POST'&&u.pathname==='/research/activities', async ({req,send,store,env,fetcher,recommendationGate})=>{
    return send(200,await researchActivities(await body(req),{env,fetcher,store,recommendationGate}));
  }],
  [({req,u})=>req.method==='GET'&&u.pathname==='/research/sources', async ({u,send,store})=>{
    const destination=u.searchParams.get('destination');
    v.assert(v.str(destination,200));
    return send(200,store.listSources(destination));
  }],
  [({req,u})=>req.method==='POST'&&u.pathname==='/discover/nearby', async ({req,send,env,fetcher,recommendationGate})=>{
    return send(200,await nearbyDiscovery(await body(req),{env,fetcher,recommendationGate}));
  }]
];

const providerRoutes=[
  [({req,u})=>req.method==='POST'&&u.pathname==='/places/preview', async ({req,send,env,fetcher})=>{
    const b=await body(req);
    v.assert(v.obj(b)&&v.str(b.query,400));
    return send(200,await searchPlaces({query:b.query},{env,fetcher}));
  }],
  [({req,u})=>req.method==='POST'&&u.pathname==='/routes/preview', async ({req,send,env,fetcher})=>{
    return send(200,await computeRoute(v.route(await body(req)),{env,fetcher}));
  }]
];

const changeTypes={
  lodging:{preview:previewLodgingPlan,prefix:'LODGING',status:'lodging_plan_recorded',conflict:'LODGING_PLAN_CONFLICT'},
  booking:{preview:previewBookingChange,prefix:'BOOKING',status:'booking_change_recorded',conflict:'BOOKING_CHANGE_CONFLICT'}
};
const coded=(code,status)=>Object.assign(Error(code),{code,status});
async function previewChange({req,send,store,planningClock,bookingPreviews,pruneBookingPreviews,t},kind) {
  const config=changeTypes[kind];
  const raw=await body(req),current=store.get(t.id);
  if (!current) {
    throw err(404,'رحلة غير موجودة');
  }
  const preview=config.preview(current,raw,{now:planningClock()});
  if (!preview.canAccept) {
    return send(200,preview);
  }
  pruneBookingPreviews();
  if (bookingPreviews.size>=100) {
    throw coded(config.prefix+'_PREVIEW_CAPACITY',429);
  }
  const previewId=randomUUID();
  bookingPreviews.set(previewId,{kind,tripId:t.id,raw,revision:current.revision,expiresAt:planningClock()+15*60000});
  return send(200,{...preview,previewId});
}
function validAcceptance(raw,pending,current,t,kind) {
  return v.obj(raw)&&Object.keys(raw).length===3&&raw.acceptChange===true&&pending?.kind===kind&&pending.tripId===t.id&&!!current&&raw.baseRevision===current.revision&&pending.revision===current.revision;
}
async function acceptChange({req,send,store,planningClock,bookingPreviews,pruneBookingPreviews,t},kind) {
  const config=changeTypes[kind],raw=await body(req);
  pruneBookingPreviews();
  const pending=bookingPreviews.get(raw?.previewId),current=store.get(t.id);
  if (!validAcceptance(raw,pending,current,t,kind)) {
    throw coded(config.prefix+'_PREVIEW_STALE',409);
  }
  const preview=config.preview(current,pending.raw,{now:planningClock()});
  if (!preview.canAccept) {
    throw coded(config.conflict,409);
  }
  const next={...preview.proposal.next,revision:current.revision+1};
  if (!store.save(next,current.revision)) {
    throw coded(config.prefix+'_REVISION_CONFLICT',409);
  }
  bookingPreviews.delete(raw.previewId);
  return send(200,{status:config.status,trip:next,model:store.getModel(t.id),routeReviewRequired:true,providerMutation:false});
}
function findProposal(store,proposalId,tripId) {
  const pr=store.getProposal(proposalId,tripId);
  if (!pr) {
    throw err(404,'اقتراح غير موجود');
  }
  return pr;
}

function requiresBookingPreview(trip,booking) {
  const key=JSON.stringify([booking.provider.trim().toLowerCase(),booking.reference.trim()]);
  if(trip.days.some(day=>day.activities.some(a=>a.bookingKey===key)))return false;
  const service={...booking,dayId:booking.day};
  if(matchBookingActivities(trip,service).length)return true;
  const day=trip.days.find(d=>d.id===booking.day);
  return !!day?.activities.some(a=>a.title===booking.title&&a.place===booking.place&&a.start===booking.start&&a.duration===booking.duration);
}

const tripRoutes=[
  [({req,p})=>req.method==='GET'&&p[2]==='wishlist'&&p.length===3, ({send,store,t})=>send(200,store.readWishlist(t.id))],
  [({req,p})=>req.method==='POST'&&p[2]==='wishlist'&&p.length===3, async ({req,send,store,t})=>send(201,store.addWishlistItem(t.id,await body(req)))],
  [({req,p})=>req.method==='DELETE'&&p[2]==='wishlist'&&p.length===4, ({p,u,send,store,t})=>send(200,store.removeWishlistItem(t.id,p[3],wishlistRevision(u.searchParams)))],
  [({req,p})=>req.method==='POST'&&p[2]==='placement-options'&&p.length===3, async ({req,send,store,t,placements})=>{
    const input=await body(req),current=store.get(t.id);
    if(!current){throw err(404,'رحلة غير موجودة')}
    const preferences=store.getPreferences();
    return send(200,placements.list(current,input,{walkBudgetKm:preferences.maxWalkKm,preferenceRevision:preferences.revision}));
  }],
  [({req,p})=>req.method==='POST'&&p[2]==='placement-options'&&p[4]==='propose'&&p.length===5, async ({req,p,send,store,t,placements})=>{
    const input=await body(req),current=store.get(t.id);
    if(!current){throw err(404,'رحلة غير موجودة')}
    return send(201,placements.propose(current,p[3],input,store));
  }],
  [({req,p})=>req.method==='GET'&&p.length===5&&p[2]==='activities'&&p[4]==='offers', ({send,t,p,partnerOffers})=>{
    let id;
    try{id=decodeURIComponent(p[3])}catch{throw err(400,'معرف النشاط غير صالح')}
    if(!v.str(id,2000)){
      throw err(400,'معرف النشاط غير صالح');
    }
    return send(200,partnerOffers.list(t,id));
  }],
  [({req,p})=>req.method==='GET'&&p[2]==='actions'&&p.length===3, ({send,t,planningClock})=>send(200,travelerReadModel(t,{now:planningClock()}).actions)],
  [({req,p})=>req.method==='GET'&&p[2]==='now'&&p.length===3, ({send,t,planningClock})=>send(200,travelerReadModel(t,{now:planningClock()}).now)],
  [({req,p})=>req.method==='GET'&&p.length===2, async ({send,t})=>{
    return send(200,{trip:t,issues:assess(t)});
  }],
  [({req,p})=>req.method==='GET'&&p[2]==='model'&&p.length===3, async ({send,store,t,readReviewedBookingPolicies,readCurrentRouteEvidence,planningClock,partnerOffers})=>{
    const model=store.getModel(t.id),now=planningClock();
    const records=readReviewedBookingPolicies?.(t)??[];
    const projected=applyReviewedBookingPolicies(model,t,records,now);
    const current=readCurrentRouteEvidence?.(t)??{};
    // Profile fallback affects read-only projection, not a saved schedule.
    const walkBudgetKm=current.walkBudgetKm??store.getPreferences().maxWalkKm;
    return send(200,applyCurrentRouteEvidence(partnerBookingStates(projected,t,partnerOffers),t,{...current,walkBudgetKm,now}));
  }],
  [({req,p})=>req.method==='POST'&&p[2]==='notes'&&p.length===3, async ({req,send,store,t})=>{
    const b=await body(req);
    if(!v.obj(b)||Object.keys(b).some(k=>!['baseRevision','dayId','text','minute'].includes(k))){
      throw err(400,'بيانات الملاحظة غير صالحة');
    }
    try{
      return send(201,store.addNote(t.id,b,randomUUID()));
    }
    catch(e){
      if(e.code==='TRIP_REVISION_CONFLICT'){
        throw err(409,'نسخة قديمة');
      }
      if(['TRIP_NOTE_INVALID','TRIP_NOTES_INVALID'].includes(e.code)){
        throw err(400,'بيانات الملاحظة غير صالحة');
      }
      throw e;
    }
  }],
  [({p})=>p[2]==='active-replan'&&p.length===3, ({req,u,send,activeReplans,t})=>
    handleReview(req,send,()=>activeReplans.template(t,u.searchParams.get('dayId')),input=>activeReplans.preview(t,input))],
  [({req,p})=>req.method==='POST'&&p[2]==='active-approve'&&p.length===3, async ({req,send,activeReplans,t})=>{
    return send(200,activeReplans.approve(t,await body(req)));
  }],
  [({req,p})=>req.method==='POST'&&p[2]==='edit-preview'&&p.length===3, async ({req,send,store,planningClock,t})=>{
    const result=previewPrivateEdit(t,await body(req),{now:planningClock()});
    if(result.status!=='edit_preview'){
      return send(200,result);
    }
    const id=randomUUID();
    store.putProposal(id,t,result.proposal);
    return send(201,{...result,id});
  }],
  [({req,p})=>req.method==='POST'&&p[2]==='proposals'&&p.length===3, async ({req,send,store,t})=>{
    const e=v.edit(await body(req));
    let proposal;
    try{
      proposal=propose({...t,routes:[]},e)
    }
    catch(e){
      throw err(422,e.message)
    }
    const id=randomUUID();
    store.putProposal(id,t,proposal);
    return send(201,{id,...proposal});
  }],
  [({req,p})=>p[2]==='proposals'&&p[4]==='route-review'&&p.length===5&&['GET','POST'].includes(req.method), ({req,p,send,store,env,fetcher,routeReviews,t})=>{
    const pr=findProposal(store,p[3],t.id);
    return handleReview(req,send,()=>routeReviews.template(t,pr),selection=>routeReviews.review(t,p[3],pr,selection,{env,fetcher}));
  }],
  [({req,p})=>req.method==='POST'&&p[2]==='proposals'&&p[4]==='route-approve'&&p.length===5, async ({req,p,send,store,routeReviews,t})=>{
    const pr=findProposal(store,p[3],t.id);
    const input=await body(req);
    if(!v.obj(input)||Object.keys(input).length!==1||!v.str(input.reviewId,100)){
      throw err(400,'مرجع المراجعة مطلوب');
    }
    return send(200,routeReviews.approve(t,p[3],pr,input.reviewId,store.saveRouteReviewed));
  }],
  [({req,p})=>req.method==='POST'&&p[2]==='proposals'&&p[4]==='approve'&&p.length===5, async ({p,send,store,t})=>{
    const pr=findProposal(store,p[3],t.id);
    if(pr.requiresRouteReview||t.days.some(d=>d.activeResume)||needsRouteReview(pr.next)){
      throw err(409,'مراجعة الانتقالات مطلوبة قبل الاعتماد');
    }
    let next;
    try{
      next=approve(t,pr)
    }
    catch(e){
      throw err(409,e.message)
    }
    if(!store.save(next,t.revision)){
      throw err(409,'نسخة قديمة');
    }
    return send(200,{trip:next,issues:assess(next)});
  }],
  [({req,p})=>req.method==='POST'&&p[2]==='route-recheck'&&p.length===3, async ({req,send,store,routeReviews,t})=>{
    const raw=await body(req),current=store.get(t.id);
    if(!current||!v.obj(raw)||Object.keys(raw).length!==1||raw.baseRevision!==current.revision){
      throw err(409,'نسخة قديمة');
    }
    const proposal={baseRevision:current.revision,next:{...current,routes:[]},issues:[],affected:current.days.map(d=>d.id),requiresRouteReview:true};
    const template=routeReviews.template(current,proposal),id=randomUUID();
    store.putProposal(id,current,proposal);
    return send(201,{id,template,requiresRouteReview:true});
  }],
  [({req,p})=>req.method==='POST'&&p[2]==='lodging-preview'&&p.length===3, ctx=>previewChange(ctx,'lodging')],
  [({req,p})=>req.method==='POST'&&p[2]==='lodging-accept'&&p.length===3, ctx=>acceptChange(ctx,'lodging')],
  [({req,p})=>req.method==='POST'&&p[2]==='booking-preview'&&p.length===3, ctx=>previewChange(ctx,'booking')],
  [({req,p})=>req.method==='POST'&&p[2]==='booking-accept'&&p.length===3, ctx=>acceptChange(ctx,'booking')],
  [({req,p})=>req.method==='POST'&&p[2]==='bookings'&&p.length===3, async ({req,send,store,t})=>{
    const b=v.booking(await body(req));
    if((t.bookingHistory??[]).some(h=>{
      try{
        const k=JSON.parse(h.bookingKey);
        return k[0]===b.provider.trim().toLowerCase()&&k[1]===b.reference.trim()
      }
      catch{
        return false
      }
    })){
      throw Object.assign(Error('BOOKING_SERVICE_REFERENCE_REQUIRED'),{code:'BOOKING_SERVICE_REFERENCE_REQUIRED',status:409});
    }
    if(requiresBookingPreview(t,b)){
      return send(409,{error:'BOOKING_LINK_SELECTION_REQUIRED',message:'يوجد نشاط مطابق أو محتمل. استخدم معاينة الحجز ثم اختر الربط صراحة قبل الاعتماد.'});
    }
    let result;
    try{
      result=importBooking(t,b)
    }
    catch(e){
      throw err(422,e.message)
    }
    if(result.imported&&!store.save(result.trip,t.revision)){
      throw err(409,'نسخة قديمة');
    }
    return send(200,result);
  }]
];

async function handleItineraries(ctx) {
  if (await runRoutes(itineraryRoutes,ctx)) {
    return true;
  }
  const {p}=ctx;
  if (p[0]==='itineraries'&&p[1]) {
    return runRoutes(draftRoutes,ctx);
  }
  return false;
}
async function handleSavedTrip(ctx) {
  const {p,store}=ctx;
  if (p[0]==='trips'&&p[1]) {
    const t=store.get(p[1]);
    if (!t) {
      throw err(404,'رحلة غير موجودة');
    }
    return runRoutes(tripRoutes,{...ctx,t});
  }
  return false;
}
function providerStatus(code) {
  if (code==='NOT_CONFIGURED') {
    return 503;
  }
  if (code==='BAD_INPUT') {
    return 400;
  }
  return 502;
}
const prefixErrors=[
  ['WISHLIST_', 'راجع بيانات قائمة الرغبات وإصدارها؛ لم يتغير برنامج الرحلة'],
  ['PREFERENCES_', 'راجع بيانات التفضيلات والإصدار؛ لم تتغير الرحلات القائمة'],
  ['ACTIVE_', 'تعذر إعادة التخطيط؛ راجع الوقت والموقع والإصدار والمواعيد المحمية'],
  ['LODGING_', 'راجع تواريخ المبيت والمواعيد والإصدار؛ لم ينفذ حجز لدى المزود'],
  ['BOOKING_', 'راجع مرجع الخدمة ومصدر التغيير والإصدار؛ لم ينفذ أي إجراء لدى المزود'],
  ['EDIT_', 'راجع التعديل والإصدار والوقت؛ لم تُحفظ تغييرات غير معتمدة']
];
const fixedErrors=[
  [e=>e.code==='RECOMMENDATION_GATE_UNAVAILABLE',503,'تعذر التحقق من قرارات الاستبعاد؛ لم تعرض ترشيحات جديدة'],
  [e=>e.code==='PROVIDER_DUPLICATE_IN_FLIGHT',409,'طلب مطابق قيد التنفيذ؛ لا ترسل طلبًا مكررًا الآن'],
  [e=>['PROVIDER_DAILY_LIMIT_REACHED','PROVIDER_DAILY_LIMIT_DISABLED'].includes(e.code),429,'تم إيقاف طلب المزود وفق حد الاستهلاك اليومي']
];
function generationFailureStatus(e) {
  return e.status??(['GENERATION_INPUT_INVALID','GENERATION_APPOINTMENT_CONFLICT'].includes(e.code)||e.code.endsWith('_INVALID')?400:409);
}
function failureRule(e) {
  if (typeof e.code!=='string') {
    return null;
  }
  const prefix=prefixErrors.find(([key])=>e.code.startsWith(key));
  if (prefix) {
    return [e.status??409,prefix[1]];
  }
  if (e.code.startsWith('GENERATION_')) {
    return [generationFailureStatus(e),'تعذر توليد المسودة أو اعتمادها؛ راجع المدخلات وحالة الطلب'];
  }
  if (e.code.startsWith('NEARBY_')) {
    return [400,'راجع طلب البحث ونقطة الانطلاق والنطاق والموافقة'];
  }
  if (/^(ROUTE_|TRANSIT_|OVERNIGHT_|PROTECTED_ACTIVITY_CHANGED|ACTIVE_DAY_REPLAN_REQUIRED|AMBIGUOUS_LOCAL_TIME|NONEXISTENT_LOCAL_TIME|INVALID_TIME_ZONE|LOCAL_TIME_INVALID)/.test(e.code)) {
    return [409,'تعذر مراجعة الانتقالات أو اعتمادها؛ راجع المحطات والإصدار والوقت'];
  }
  if (e.code.startsWith('USAGE_')) {
    return [503,'تعذر التحقق من حد الاستهلاك؛ لم يُسمح بطلب جديد'];
  }
  return null;
}
function handleFailure(e,send) {
  const fixed=fixedErrors.find(([matches])=>matches(e));
  const rule=fixed?fixed.slice(1):failureRule(e);
  if (rule) {
    const [status,message]=rule;
    return send(status,{error:e.code,message});
  }
  if (e instanceof ProviderError) {
    return send(providerStatus(e.code),{error:e.code,message:e.message});
  }
  return send(e.status??500,{error:e.status?'REQUEST_FAILED':'INTERNAL',message:e.status?e.message:'خطأ داخلي'});
}
function classificationFor(status,data) {
  if (status>=400) {
    return classifyFailure(data?.error,status);
  }
  if (Array.isArray(data?.errors)&&data.errors.length) {
    return {outcome:'partial',category:'partial'};
  }
  return {outcome:'success',category:'ok'};
}
function requestObserver(req,res,{observer,recommendationDelivery,requestAuthorized}) {
  const traceId=randomUUID(),started=performance.now();
  let operation='unknown',logged=false;
  const record=classification=>{
    if (logged) {
      return;
    }
    logged=true;
    safeRecord(observer,{traceId,operation,...classification,durationMs:Math.min(86400000,Math.max(0,Math.round(performance.now()-started)))});
  };
  res.once('close',()=>{
    if (!res.writableFinished) {
      record({outcome:'failed',category:'aborted'});
    }
  });
  const send=(status,data)=>{
    if(requestAuthorized&&!requestAuthorized()){
      status=401;
      data={error:'SESSION_NOT_LIVE',message:'انتهت الجلسة أو أُلغي تفويضها'};
    }
    const payload=JSON.stringify(data),classification=classificationFor(status,data);
    res.once('finish',()=>record(classification));
    try {
      recommendationDelivery?.attach(res,{method:req.method,path:new URL(req.url,'http://localhost').pathname,status,data});
    } catch {
      // Optional recommendation ledger must never block response.
    }
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Rihla-Trace-Id':traceId});
    res.end(payload);
    return true;
  };
  return {traceId,send,setOperation:value=>{operation=value}};
}
const handlers=[handleItineraries,ctx=>runRoutes(collectionRoutes,ctx),ctx=>runRoutes(researchRoutes,ctx),ctx=>runRoutes(providerRoutes,ctx),handleSavedTrip];
async function dispatch(req,context,tracking) {
  const u=new URL(req.url,'http://localhost'),{send}=tracking;
  tracking.setOperation(httpOperation(req.method,u.pathname));
  const p=u.pathname.split('/').filter(Boolean),{env,secret}=context;
  if (req.method==='GET'&&u.pathname==='/health') {
    return send(200,{status:'ok',mode:'local-development',openaiConfigured:!!(env.OPENAI_API_KEY&&env.OPENAI_MODEL),mapsConfigured:!!env.GOOGLE_MAPS_API_KEY});
  }
  const given=Buffer.from(req.headers.authorization??'');
  if (given.length!==secret.length||!timingSafeEqual(given,secret)) {
    throw err(401,'غير مصرح');
  }
  const ctx={...context,req,u,p,send};
  for (const handle of handlers) {
    if (await handle(ctx)) {
      return true;
    }
  }
  throw err(404,'مسار غير موجود');
}
// Test/development opt-in only. Explicit injected adapters remain supported.
function configuredGenerationPlaceSearch(env,adapter){
  if(typeof adapter==='function')return adapter;
  if(env.RIHLA_GENERATION_PREPARE_PLACES==='1'&&env.RIHLA_GENERATION_ENABLED==='1'&&env.GOOGLE_MAPS_API_KEY)return searchPlaces;
  return undefined;
}
export function createServer({store,env=process.env,fetcher=fetch,token=env.RIHLA_DEV_TOKEN,observer,generationResearcher,generationRoute,generationPlaceSearch,generationModelBudgetProfile='legacy',activeRoute,activeClock,routeReviewRoute,recommendationDelivery,recommendationGate,planningClock=Date.now,readReviewedBookingPolicies,readCurrentRouteEvidence,requestAuthorized,readPlacementMatrix,generationAudit,durableGenerationDrafts=false,partnerOffers=configuredPartnerOffers(env)}={}){
  if(!token||token.length<16||token==='replace-with-random-local-token'){
    throw Error('Set a random RIHLA_DEV_TOKEN, at least 16 characters');
  }
  const secret=Buffer.from('Bearer '+token),routeReviews=createRouteReviews({clock:planningClock,longTripBudget:generationModelBudgetProfile==='expanded_v1'?LONG_TRIP_ROUTE_BUDGET:undefined,listTransportChoices:id=>store.listTransportChoices?.(id)??[],...(routeReviewRoute?{route:routeReviewRoute}:{}),...(requestAuthorized&&store.listConfirmedPlaces?{listConfirmedPlaces:store.listConfirmedPlaces,forgetObsoleteConfirmedPlace:store.forgetObsoleteConfirmedPlace}:{})}),generation=createItineraryGeneration({store,env,fetcher,clock:planningClock,researcher:generationResearcher,route:generationRoute,recommendationGate,generationAudit,durableDrafts:durableGenerationDrafts,modelBudgetProfile:generationModelBudgetProfile,preparePlaceSearch:configuredGenerationPlaceSearch(env,generationPlaceSearch)}),activeReplans=createActiveReplans({store,env,fetcher,...(activeRoute?{route:activeRoute}:{}),clock:activeClock??planningClock});
  const placements=createPlacementOptions({clock:planningClock,readMatrix:readPlacementMatrix});
  const bookingPreviews=new Map();
  const pruneBookingPreviews=()=>{
    for (const [id,p] of bookingPreviews) {
      if (p.expiresAt<=planningClock()) {
        bookingPreviews.delete(id);
      }
    }
  }
  const context={store,env,fetcher,secret,routeReviews,generation,activeReplans,bookingPreviews,pruneBookingPreviews,planningClock,recommendationGate,partnerOffers,placements,readReviewedBookingPolicies,readCurrentRouteEvidence};
  return http.createServer((req,res)=>{
    const tracking=requestObserver(req,res,{observer,recommendationDelivery,requestAuthorized});
    return traceContext(observer,tracking.traceId,async()=>{
      try{
        return await dispatch(req,context,tracking);
      }
      catch(e){
        return handleFailure(e,tracking.send);
      }
    });
  });
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const store=openStore(process.env.RIHLA_DB??'./rihla.sqlite');
  const observer=openOperations(operationsPath(process.env));
  const server=createServer({store,observer});
  server.on('close',()=>observer.close());
  server.listen(Number(process.env.PORT??8787),'127.0.0.1',()=>console.log('RIHLA local dev server ready'));
}
