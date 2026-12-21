// #786: fixed synthetic context, not the ordinary request builder or a V2 journey.
// Authentication belongs to the current server session. Only GET is used on entry.
const {sameJson}=require('./program-refresh.cjs');
const {dateRange}=require('./format.cjs');
const {planView}=require('./reference-plan-view.cjs');
const {datedJourneyRows}=require('./whole-journey.cjs');

const ROOT='/unified-dated-destination-fixture';
const REQUEST='00000000-0000-4000-8000-000000000013';
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const MISMATCH='تعذّر التحقق من عينة الرحلة أو نسختها. لن نعيد الإعداد أو الحفظ.';
function requireMatch(ok){if(!ok)throw new Error(MISMATCH)}

function validIdentity(e){
  return e?.kind==='dated_destination'&&e.requestId===REQUEST&&UUID.test(e.draftId)&&UUID.test(e.tripId)&&
    Number.isSafeInteger(e.revision)&&e.revision>0&&['preview','saved'].includes(e.status)&&
    e.readiness==='conditional'&&e.bookingExecuted===false;
}
function validBoundaries(e){
  const j=e.journey;
  return e.context?.origin?.value===null&&e.context?.returnCity?.value===null&&j?.version===1&&
    j.outbound?.status==='unresolved'&&j.outbound.segment===null&&j.return?.status==='unresolved'&&
    j.return.segment===null&&j.estimatedTotalCost===null&&
    !Object.hasOwn(j,'origin')&&!Object.hasOwn(j,'travelSegments');
}
function view(e){
  requireMatch(validIdentity(e)&&validBoundaries(e));
  const j=e.journey,p=j.referencePlan;
  requireMatch(p?.version===2&&p.strategy==='reference_model'&&Array.isArray(p.days)&&p.days.length>0);
  const range=dateRange(e.timing?.startDate,e.timing?.endDate);
  requireMatch(range&&e.context?.destination?.value);
  // Validate the presentation before enabling a write, not after it.
  const plan=planView(p);
  for(const day of p.days)datedJourneyRows(j,day.id);
  return {title:e.context.destination.value,range,plan,journey:j};
}
function checked(e){view(e);return e}
function matchesSummary(row,e){
  return row?.kind==='dated_destination'&&row.id===e.tripId&&row.revision===e.revision&&
    row.readiness===e.readiness&&sameJson(row.destination,e.context.destination)&&sameJson(row.timing,e.timing);
}
function savedCopy(preview){return {...preview,status:'saved'}}
function saveBody(preview){
  requireMatch(preview.status==='preview');
  return {requestId:REQUEST,draftId:preview.draftId,resultRevision:preview.revision,tripId:null,baseRevision:null};
}

function datedApi(source){
  requireMatch(source?.datedFixture===true);
  const requestPath=ROOT+'/requests/'+REQUEST;
  async function recover(){
    try{return checked(await source.get(requestPath))}catch(e){
      if(e?.status===404&&e.code==='NOT_FOUND')return null;
      throw e;
    }
  }
  async function discover(){
    const current=await recover();
    const {trips}=await source.get(ROOT+'/trips');
    requireMatch(Array.isArray(trips));
    requireMatch(current?.status==='saved'?trips.length===1&&matchesSummary(trips[0],current):trips.length===0);
    return {current,trips};
  }
  async function verify(expected){
    const state=await discover();
    requireMatch(sameJson(state.current,expected));
    return state;
  }
  async function stage(){
    const initial=await discover();
    if(initial.current)return initial;
    const preview=checked(await source.post(ROOT+'/requests',{requestId:REQUEST}));
    requireMatch(preview.status==='preview');
    return verify(preview);
  }
  async function save(preview){
    checked(preview);
    const body=saveBody(preview),expected=savedCopy(preview);
    const initial=await discover();
    if(sameJson(initial.current,expected))return initial;
    requireMatch(sameJson(initial.current,preview));
    const reply=checked(await source.post(ROOT+'/save',body));
    requireMatch(sameJson(reply,expected));
    return verify(expected);
  }
  async function open(state,id){
    requireMatch(state.current?.status==='saved'&&state.trips.some(row=>row.id===id&&matchesSummary(row,state.current)));
    const read=checked(await source.get(ROOT+'/trips/'+encodeURIComponent(id)));
    requireMatch(sameJson(read,state.current));
    return read;
  }
  return {discover,stage,save,open};
}
module.exports={datedApi,view,ROOT,REQUEST};
