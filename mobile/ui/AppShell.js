// Traveler shell (owner, 14 Dec: Codex v28, the latest approved version): البداية · رحلاتي · المساعد · استكشف · الآن, and «حسابي»
// under «المزيد» beside the bar.
import React,{useCallback,useEffect,useMemo,useState} from 'react';
import {ActivityIndicator,Linking,Platform,SafeAreaView,ScrollView,StyleSheet,View} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {useFonts,IBMPlexSansArabic_400Regular,IBMPlexSansArabic_500Medium,IBMPlexSansArabic_600SemiBold,IBMPlexSansArabic_700Bold} from '@expo-google-fonts/ibm-plex-sans-arabic';
import {Banner,Button,TabBar,Txt} from './components';
import WishSearch from './screens/WishSearch';
import {VisitMediaContext} from './VisitCover';
import GeneralDecision from './GeneralDecision';
import PartialDraft from './screens/PartialDraft';
import TripsScreen from './screens/TripsScreen';
import DatedFixtureSession from './DatedFixtureSession';
import NewTripFlow from './screens/NewTripFlow';
import TripStart,{FlexiblePlan} from './screens/TripStart';
import {useResultSource,ResultSourceContext} from './fixture-context';
import {useWebStartState} from './web-draft';
import HomeScreen from './screens/HomeScreen';
import {MoreScreen,ShellHeader,SoonTab} from './screens/ShellExtras';
import {openExternal,useMail} from './use-mail';
const mm=require('./mail-model.cjs');
import NowScreen from './screens/NowScreen';
import AccountScreen from './screens/AccountScreen';
import EditFlow from './screens/EditFlow';
import {PrivacyArea,usePrivacy} from './use-privacy';
import {useRouteCheck} from './use-route-check';
import RunningLate from './screens/RunningLate';
import DayScreen from './screens/DayScreen';
import TravelerAnswer from './TravelerAnswer';
import ScreenBoundary from './ScreenBoundary';
import Removal from './screens/Removal';
import ActivityScreen from './screens/ActivityScreen';
import PreferenceEditor from './screens/PreferenceEditor';
import AddActivitySheet from './screens/AddActivitySheet';
import LodgingFlow from './screens/LodgingFlow';
import FixedOnTrip from './screens/FixedOnTrip';
import ReturnPlanFlow from './screens/ReturnPlanFlow';
import BookingsScreen from './screens/BookingsScreen';
import {BookingRequestBlock} from './BookingRequest';
const {color:c,space,size}=require('./tokens.cjs');
const nav=require('./nav-policy.cjs');
const vm=require('./view-models.cjs');
const dm=require('./day-model.cjs');
const nt=require('./new-trip-model.cjs');
const {discoverPilot,pilotReminder}=require('./operator-recovery.cjs');
const rpm=require('./return-plan-model.cjs');
const rcm=require('./recheck-model.cjs');
const am=require('./activity-model.cjs');
const brm=require('./booking-request-model.cjs');
const pm=require('./prefs-model.cjs');
const tr=require('./trip-request-model.cjs');
const plm=require('./placement-model.cjs');
const om=require('./offline-model.cjs');
const wm=require('./wishlist-model.cjs');
const {matchesTrip,applyRefresh}=require('./program-refresh.cjs');
const {localClock}=require('../trip-presentation.cjs');
const albm=require('./album-model.cjs');
const lm=require('./lodging-model.cjs');
const rck=require('./route-check-model.cjs');
const ta=require('./trips-actions.cjs');
const em=require('./edit-model.cjs');
const sl=require('./shell-load.cjs');
const cm=require('./checklist-model.cjs');
const rv=require('./reference-plan-view.cjs');
const rdv=require('./reference-day-view.cjs');
const hm=require('./home-model.cjs');
const fx=require('./unified-fixture-client.cjs');

const EDITS=new Set(['move','remove']);
// Directions to the next activity by name in the maps app (a search, not a verified route).
function openDirections(name){
 Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(name)}`).catch(()=>{});
}
// Today is the destination's date (day.zone), not the device's.
async function loadLate(source,trip,now){
 const model=await source.get(`/trips/${trip.id}/model`);
 if(rv.fromTripModel(model))throw new Error('«تأخرت» غير متاح بعد لرحلة أعدّ النموذج برنامجها.');
 const day=model.days.find(d=>localClock(d.zone,now)?.date===d.date);
 if(!day)throw new Error('لا يوجد في البرنامج يوم لتاريخ اليوم.');
 const template=await source.get(`/trips/${trip.id}/active-replan?dayId=${encodeURIComponent(day.id)}`);
 return {tripId:trip.id,title:trip.destination??'',template,day};
}
function NowArea({late,nowView,source,onLate,onDone,onCancel,checks,onToggleCheck}){
 const next=nowView?.next;
 if(!late)return <NowScreen view={nowView} onGo={next?()=>openDirections(next):null} onLate={onLate} checks={checks} onToggleCheck={onToggleCheck}/>;
 return <RunningLate template={late.template} day={late.day} locality={late.title} api={lateApi(source,late.tripId)} now={Date.now} onDone={onDone} onCancel={onCancel}/>;
}
const enc=encodeURIComponent;
// A trip the model planned (#485), opened from «رحلاتي» or the device copy: the app's own day
// screen and activity page (owner, 11 Dec), built from the model's plan. Read-only for now:
// edits, bookings and photos follow once the plan carries them (#551, #485).
const removal=require('./removal.cjs');
const {partialTarget}=require('./partial-display.cjs');
const offlineSource=source=>source.readPartial?{readPartial:offlinePartial}:null;
const offlinePartial=async()=>{throw new Error('offline')};
function ReferenceTrip({program,plan,onBack,onOpenUrl,source,onUpdated,onBegin}){
 if(Platform.OS==='web'&&plan.version===3&&source?.readPartial)return <ScrollView contentContainerStyle={s.partial}>
  <PartialDraft key={program.tripId+':'+program.model.revision} read={source.readPartial}
   tripId={program.tripId} revision={program.model.revision} onBack={onBack}/>
 </ScrollView>;
 return <VisitMediaContext.Provider value={program.model.activityMedia}><ReferenceDays program={program} plan={plan} onBack={onBack} onOpenUrl={onOpenUrl} source={source} onUpdated={onUpdated} onBegin={onBegin}/></VisitMediaContext.Provider>;
}
function ReferenceDays({program,plan,onBack,onOpenUrl:onError,source,onUpdated,onBegin}){
 const enabled=Platform.OS==='web'&&source?.partialRemoval&&plan.version===3;
 const [editing,setEditing]=useState(()=>enabled&&Boolean(removal.pending(program.tripId)));
 const [dayId,setDayId]=useState(null),[visit,setVisit]=useState(null);
 const today=new Date().toISOString().slice(0,10);
 const journey=rv.fromTripModel(program.model)?.journey;
 const view=rdv.referenceDayView({plan,dayId,today,journey});
 const activity=visit&&rdv.referenceActivityView({plan,dayId:visit.dayId,visitId:visit.id});
 const selected=visit&&plan.days.find(d=>d.id===visit.dayId)?.visits.find(v=>v.id===visit.id);
 const editable=enabled&&removal.canEdit(program.model,selected);
 const finish=(model,day,message)=>{
  setVisit(null);setDayId(day);setEditing(false);onUpdated(model,message);
 };
 if(enabled&&editing)return <Removal model={program.model} source={source} visit={visit} onFinish={finish} onBack={onBack}/>;
 const details=editable?{...activity,flags:activity.flags.filter(label=>label!=='للعرض فقط')}:activity;
 if(activity)return <ActivityScreen view={details} onRemove={editable?()=>{onBegin();setEditing(true)}:undefined} album={null} request={null} onBack={()=>setVisit(null)} onError={onError}/>;
 const visitEdit=Platform.OS==='web'&&source?.visitEdit?{api:source.visitEdit,model:program.model,onUpdated,onBegin}:null;
 return <DayScreen view={view} tripTitle={program.title||'رحلتي'} requestId={program.model.requestId} decision={<GeneralDecision key={program.model.revision} model={program.model} source={source} onUpdated={onUpdated}/>} visitEdit={visitEdit} readOnly={source?.calibrationReadOnly} journey={journey} onSelectDay={setDayId} onBack={onBack}
  gaps={mm.gapsView(program.gaps,Date.now(),view.dayId,program.tripId)} onOpenUrl={url=>openExternal(url,onError)}
  onOpenVisit={item=>setVisit({dayId:view.dayId,id:item.activityId})}
  lodgingLine={view.empty?null:`من ${view.startPlace} إلى ${view.endPlace}`}/>;
}
function useRecoveryFocus(source,load,setNewTrip){
 useEffect(()=>{
  const initial=source.generalPreview?.initial;
  if(Platform.OS!=='web'||!initial?.recoveryOnly||!initial.travelerAnswer)return;
  let mounted=true;
  const refresh=async()=>{
   const before=source.recoveredOriginal;
   await load();
   if(mounted&&!before&&source.recoveredOriginal)setNewTrip(false);
  };
  window.addEventListener('focus',refresh);
  return ()=>{mounted=false;window.removeEventListener('focus',refresh)};
 },[source,load,setNewTrip]);
}
function TripsArea(props){
 const {newTrip,source,setNewTrip,onRefresh,onSaved}=props;
 if(newTrip&&source.travelerAnswer){
  const back=()=>{setNewTrip(false);onRefresh()};
  return <ScreenBoundary onBack={back}><TravelerAnswer key={newTrip.answerTrip?.id??'draft'}
   onBegin={props.onBegin} source={source} trip={newTrip.answerTrip} onSaved={onSaved} onBack={back}/></ScreenBoundary>;
 }
 const onOriginal=source.recoveredOriginal?()=>setNewTrip({original:true}):null;
 return <TripFlows {...props} onOriginal={onOriginal}/>;
}
function TripFlows({newTrip,setNewTrip,onOriginal,offline,source,view,onOpen,onSaved,mail,onOpenBooking,pending,onAction,onForward,account,flexible,onFlexibleSaved,onOpenFlexible,fixture}){
 const fromBooking=offline?null:id=>{const initial=mail.formFor(id);if(initial)setNewTrip({initial})};
 // «ابدأ من أي شيء» (#583): a new trip starts here; a dated request continues in the form below.
 // A flexible plan in flight when the app closed (#320) resumes here too, read back, not started again.
 const flexResume=fx.flexibleResume(newTrip?.resume);
 if(newTrip&&source.generalPreview&&!newTrip.initial&&!newTrip.resume){
  const initial={...nt.initialForm(),...require('./general-entry.cjs').entry(newTrip.destination),initialDestination:newTrip.destination,manual:{destination:!!newTrip.destination},origin:source.generalPreview.initial?.previousOrigin??''};
  return <ScreenBoundary onBack={()=>setNewTrip(false)}><NewTripFlow api={newTripApi(source,setNewTrip)} initial={initial}
   onAttempt={pending.remember} onCancel={()=>setNewTrip(false)} onSaved={onSaved}/></ScreenBoundary>;
 }
 if(newTrip&&(!source.operatorPilot||source.calibrationLabel)&&!newTrip.initial&&(!newTrip.resume||flexResume))return <ScreenBoundary onBack={()=>setNewTrip(false)}><TripStart initialStage={newTrip.stage} initialDestination={newTrip.destination??''} initialRequest={newTrip.request} account={account} arrivals={mail.arrivals} onStartFrom={fromBooking} onForward={onForward} onDated={initial=>setNewTrip({initial})} onCancel={()=>setNewTrip(false)}
  fixture={fixture} onSaved={onFlexibleSaved} resume={flexResume} onAttempt={pending.remember}/></ScreenBoundary>;
 // A render error here shows a message instead of closing the app (#21); the saved request stays.
 if(newTrip)return <ScreenBoundary onBack={()=>setNewTrip(false)}><NewTripFlow api={newTripApi(source,setNewTrip)} initial={newTrip.initial} resume={newTrip.resume??null} onAttempt={pending.remember} onCancel={()=>setNewTrip(false)} onSaved={onSaved}/></ScreenBoundary>;
 const start=offline||source.recoveredOriginal||source.calibrationReadOnly||source.calibrationRepair?null:()=>setNewTrip(source.operatorPilot&&pending.record?{resume:pending.record}:{});
 // A new trip still being built when the app closed (#320); reading it back needs the server.
 const resume=pending.record&&!offline?{...(source.operatorPilot?pilotReminder(pending.record):nt.pendingView(pending.record)),onResume:()=>setNewTrip({resume:pending.record}),onDismiss:source.operatorPilot?null:()=>pending.remember(null)}:null;
 return <TripsScreen onOriginal={onOriginal} view={view} onOpenTrip={onOpen} onAction={onAction} onStart={start} onOpenOther={onOpen} arrivals={mail.arrivals} onStartFrom={fromBooking} onOpenBooking={offline?null:onOpenBooking} resume={resume} onForward={onForward} flexible={flexible} onOpenFlexible={onOpenFlexible}/>;
}
// A saved flexible plan (#615), read back without a new search. Read-only until dates are set.
function FlexibleTrip({trip,onBack}){
 const sourceNote=fx.sourceNote(useResultSource());
 return <ScrollView contentContainerStyle={{padding:16,gap:16,paddingBottom:120}}>
  <Txt accessibilityRole="button" onPress={onBack} style={{color:c.primary,alignSelf:'flex-end',paddingVertical:10}}>→ رحلاتي</Txt>
  <Txt weight="bold" style={{fontSize:size.xl}} accessibilityRole="header" aria-level={1}>{trip.view?.title??'خطة مرنة'}</Txt>
  {trip.loading&&<ActivityIndicator color={c.primary}/>}
  {trip.error&&<Banner tone="danger" text={trip.error}/>}
  {trip.view?.plan&&sourceNote&&<Banner tone={sourceNote.tone} text={sourceNote.text}/>}
  {trip.view?.plan&&<FlexiblePlan view={trip.view.plan}/>}
 </ScrollView>;
}
function bookingApi(source,tripId){
 const base=`/trips/${tripId}/booking-requests`;
 return {
  create:body=>source.post(base,body),
  approve:(id,expectedRevision)=>source.post(`${base}/${enc(id)}/approve`,{expectedRevision,confirm:true}),
  cancel:(id,expectedRevision)=>source.post(`${base}/${enc(id)}/cancel`,{expectedRevision}),
  messages:id=>source.get(`${base}/${enc(id)}/messages`),
 };
}
// The activity's «اطلب الحجز عنّي» block, only when there is something it can do (#196).
function requestFor(program,source,onChanged){
 const visit=program.visit,day=program.model?.days?.find(d=>d.id===visit.dayId);
 const item=day?.items.find(i=>i.id===visit.itemId);
 if(!brm.activityBooking(program.requests,item?.activityId))return null;
 return <BookingRequestBlock key={item.id} list={program.requests} activityId={item.activityId} item={item} day={day} api={bookingApi(source,program.tripId)} onChanged={onChanged}/>;
}
function newTripApi(source,setNewTrip){
 return {
  openAnswer:()=>setNewTrip({initial:nt.initialForm()}),
  generalPreview:Platform.OS==='web'?source.generalPreview:undefined,
  acceptWholeJob:Platform.OS==='web'?source.acceptWholeJob:undefined,
  travelerCase:source.travelerCase,calibrationReadOnly:source.calibrationReadOnly,calibrationLabel:source.calibrationLabel,chargeNotice:source.chargeNotice,
  operatorPilot:Platform.OS==='web'&&source.operatorPilot===true,
  readPartial:Platform.OS==='web'?source.readPartial:undefined,
  partialRemoval:Platform.OS==='web'&&source.partialRemoval,
  requestId:()=>source.get('/itineraries/request-id'),
  generate:body=>source.post('/itineraries/generate',body),
  acceptJob:body=>source.post('/itineraries/jobs',body),
  savedModel:id=>source.get(`/trips/${enc(id)}/model`),
  jobStatus:id=>source.get(`/itineraries/jobs/${enc(id)}`),
  read:id=>source.get(`/itineraries/${enc(id)}`),
  template:id=>source.get(`/itineraries/${enc(id)}/route-review`),
  review:(id,selection)=>source.post(`/itineraries/${enc(id)}/route-review`,selection),
  approve:(id,reviewId)=>source.post(`/itineraries/${enc(id)}/approve`,{reviewId,acceptTentativeActivities:true}),
  // ReferencePlanSaveProposed: the model's program is saved for planning, no route review id.
  approveReference:(id,body)=>source.post(`/itineraries/${enc(id)}/approve`,body),
  editPreview:(id,body)=>source.post(`/itineraries/${enc(id)}/edit-preview`,body),
  editAccept:(id,body)=>source.post(`/itineraries/${enc(id)}/edit-accept`,body),
  search:query=>source.post('/places/preview',query),
 };
}
function lateApi(source,tripId){
 return {
  search:query=>source.post('/places/preview',query),
  preview:body=>source.post(`/trips/${tripId}/active-replan`,body),
  approve:body=>source.post(`/trips/${tripId}/active-approve`,body),
 };
}
// atomic (#605): route-approve for a wishlist proposal carries a requestId kept per review, and both
// revisions, so a lost reply is recovered by resending the same body (contract #682).
function editApi(source,tripId,atomic=null){
 const proposal=pid=>`/trips/${tripId}/proposals/${pid}`;
 const approveBody=reviewId=>{
  if(!atomic)return {reviewId};
  atomic.requestIds[reviewId]??=globalThis.crypto.randomUUID();
  return {reviewId,requestId:atomic.requestIds[reviewId],baseRevision:atomic.baseRevision,wishlistRevision:atomic.wishlistRevision};
 };
 return {
  preview:body=>source.post(`/trips/${tripId}/edit-preview`,body),
  propose:body=>source.post(`/trips/${tripId}/proposals`,body),
  template:pid=>source.get(`${proposal(pid)}/route-review`),
  search:query=>source.post('/places/preview',query),
  review:(pid,selection)=>source.post(`${proposal(pid)}/route-review`,selection),
  approve:(pid,reviewId)=>{
   const body=approveBody(reviewId);
   if(!atomic)return source.post(`${proposal(pid)}/route-approve`,body);
   // A lost reply may hide a save: say so, keep the same requestId, and accept only this attempt's receipt.
   return source.post(`${proposal(pid)}/route-approve`,body).then(reply=>{
    if(!wm.isOwnReceipt(reply,{tripId,baseRevision:body.baseRevision,requestId:body.requestId,wishItemId:atomic.wishItemId,wishlistRevision:atomic.wishlistRevision}))throw new Error(wm.RECEIPT_UNCLEAR);
    return reply;
   },e=>{throw e?.offline||!e?.status?new Error(wm.RECEIPT_UNCLEAR):e});
  },
 };
}
function lodgingApi(source,tripId){
 return {
  preview:body=>source.post(`/trips/${tripId}/lodging-preview`,body),
  accept:body=>source.post(`/trips/${tripId}/lodging-accept`,body),
  search:query=>source.post('/places/preview',query),
 };
}
// Lodging confirmations read from mail (#184) prefill the nights they cover (#308).
function mailLodgings(inbox){
 return (inbox?.items??[]).filter(i=>i.kind==='lodging'&&i.extracted&&i.reportedState!=='reported_cancelled').map(i=>i.extracted);
}
// The program's «المبيت» card and day line; no button offline (changes need the server).
function lodgingProps(model,dayId,open){
 return {lodging:lm.summary(model),lodgingLine:lm.dayLine(model,dayId),onLodging:open?()=>open({kind:'lodging'}):null,onAddFixed:open?()=>open({kind:'fixed',dayId}):null,
  onReturnPlan:open&&rpm.isDepartureDay(model,dayId)?()=>open({kind:'return',dayId}):null,
  bookings:(model.bookings??[]).length,onBookings:open?()=>open({kind:'bookings'}):null};
}
// The day the automatic transition check looks at (#312): online, a program open, no visit or flow.
function routeCheckTarget(program,source,today,idle){
 if(!idle||!program||program.visit||rv.fromTripModel(program.model))return null;
 return {tripId:program.tripId,model:program.model,dayId:dm.dayProgramView({model:program.model,dayId:program.dayId,today}).dayId,api:editApi(source,program.tripId)};
}
// «أعد حساب التنقل» (#311): offered only online, for a day ahead with a real transition to check.
function recheckProps(model,dayId,today,start){
 return {onRecheck:start&&rcm.recheckable(model,dayId,today)?()=>start(dayId):null};
}
// A fixed appointment on a saved trip (#309) is recorded through booking-preview/accept (#307).
function bookingChangeApi(source,tripId){
 return {
  preview:body=>source.post(`/trips/${tripId}/booking-preview`,body),
  accept:body=>source.post(`/trips/${tripId}/booking-accept`,body),
 };
}
// «خطة العودة» (#383, proposed): a read-only estimate, never saved.
function returnPlanApi(source,tripId){
 return {preview:body=>source.post(`/trips/${tripId}/return-plan-preview`,body),search:query=>source.post('/places/preview',query)};
}
// Full-screen flows opened from the program's day (#308 lodging, #309 fixed appointment, #310 bookings).
function ProgramSheet({sheet,program,source,inbox,onDone,onCancel,onWishSaved}){
 if(sheet.kind==='wishSearch')return <WishSearch lookup={sheet} source={source} onClose={onCancel} onDone={onWishSaved}/>;
 if(sheet.kind==='bookings')return <BookingsScreen model={program.model} api={bookingChangeApi(source,program.tripId)} onDone={onDone} onCancel={onCancel}/>;
 if(sheet.kind==='return')return <ReturnPlanFlow model={program.model} dayId={sheet.dayId} locality={program.title} api={returnPlanApi(source,program.tripId)} onCancel={onCancel}/>;
 if(sheet.kind==='fixed')return <FixedOnTrip model={program.model} dayId={sheet.dayId} api={bookingChangeApi(source,program.tripId)} onDone={onDone} onCancel={onCancel}/>;
 return <LodgingFlow model={program.model} locality={program.title} mailLodgings={mailLodgings(inbox)} api={lodgingApi(source,program.tripId)} onDone={onDone} onCancel={onCancel}/>;
}
function editTarget(model,visit){
 const day=model.days.find(d=>d.id===visit.dayId);
 const item=day?.items.find(i=>i.id===visit.itemId);
 return item?{activityId:item.activityId,title:item.title,dayId:day.id,booked:em.isBooked(item)}:null;
}

function homeBookingProps(offline,mail,openTripList,setNewTrip){
 if(offline){return {arrival:null,onStartFrom:null}}
 const onStartFrom=id=>{
  const initial=mail.formFor(id);
  if(initial){openTripList();setNewTrip({initial})}
 };
 return {arrival:mm.firstStartableArrival(mail.arrivals),onStartFrom};
}

function tripActions(offline,focus,runAction,openFlexible,fixture){
 return {onAction:focus?runAction:null,onOpenFlexible:offline?null:openFlexible,fixture:offline?null:fixture};
}

function checklistProps(focus,checksText,toggleCheck){
 if(!focus){return {checks:{},onToggleCheck:null}}
 return {checks:cm.readChecks(checksText,focus.id),onToggleCheck:(itemId,done)=>toggleCheck(focus.id,itemId,done)};
}

const tabBadge=(phase,badge)=>phase==='during'?null:badge;
const previewLabel=preview=>preview?'معاينة ببيانات تجريبية من العقد — ليست رحلة حقيقية':'متصل بخادم التطوير المحلي';

function offlineDetails(store,optedIn,offline){
 return {available:!!store,optedIn,freshness:offline?om.freshness(offline.savedAt,Date.now()):null};
}
function useOpenedProgram(){
 const [opened,setOpened]=useState(null);
 const partial=opened?.partial;
 const activeProgram=React.useRef(null);
 React.useLayoutEffect(()=>{
  activeProgram.current=partial?null:opened;
  return ()=>{activeProgram.current=null};
 },[opened,partial]);
 return {opened,partial,program:partial?null:opened,setProgram:setOpened,activeProgram};
}
function wishSearchProps(source,offline,searchWish){
 if(offline||!source.wishSearch)return {};
 return {onSearchWish:()=>searchWish(null),needsMatch:source.wishSearch.needsMatch};
}
function PlacementSheet({placing,program,approvePlacement,closePlacement,openWishPlacement,addToWishlist}){
 return <AddActivitySheet key={placing.wish?`${placing.wish.id}:${placing.result.evidenceStatus}`:'candidate'}
     view={placing.wish?plm.wishlistPlacementView({result:placing.result,model:program.model,item:placing.wish,wishlist:program.wishlist}):plm.placementView({result:placing.result,model:program.model,candidate:placing.candidate})} busy={placing.busy} error={placing.error}
     onApprove={approvePlacement} onCancel={closePlacement} onConsent={placing.wish?()=>openWishPlacement(placing.wish,true):null}
     onAlternative={placing.wish?id=>{const alt=program.wishlist?.items.find(i=>i.id===id);if(alt)openWishPlacement(alt)}:null}
     onWishlist={wm.canAdd(program.wishlist,placing.candidate)?()=>addToWishlist(placing.candidate):null}/>;
}

function ShellStatus({fontsLoaded,data,error,load,onExit,tab,store}){
 if(!fontsLoaded||(!data&&!error))return <SafeAreaView style={s.center}><ActivityIndicator color={c.primary}/></SafeAreaView>;
 // A remembered development connection can go stale (#306): leave it from the error screen too.
 return <SafeAreaView style={s.center}><Banner tone="danger" text={error}/><Button title="أعد المحاولة" onPress={load}/>{onExit&&<Button variant="quiet" title="غيّر الاتصال" onPress={()=>{tab?.clear();store?.clear();onExit()}}/>}</SafeAreaView>;
}

export default function AppShell(props){
 if(props.source.datedFixture)return <DatedFixtureSession {...props}/>;
 if(props.source.operatorPilot)return <OperatorSession {...props}/>;
 return <SessionShell {...props}/>;
}

function OperatorSession(props){
 const {source,onExit}=props;
 const [check,setCheck]=useState(0);
 const [result,setResult]=useState(null);
 useEffect(()=>{
  let active=true;
  discoverPilot(source).then(record=>{
   if(active)setResult({source,check,record});
  }).catch(()=>{if(active)setResult({source,check,failed:true})});
  return ()=>{active=false};
 },[source,check]);
 if(result?.source!==source||result.check!==check){
  return <SafeAreaView style={s.center}><ActivityIndicator color={c.primary} accessibilityLabel="نتحقق من الطلب السابق"/></SafeAreaView>;
 }
 if(result.failed)return <SafeAreaView style={s.center}>
  <Banner tone="warn" text="تعذّر التحقق من الطلب السابق. لم نرسل طلبًا جديدًا."/>
  <Button title="تحقق من الطلب السابق" onPress={()=>setCheck(n=>n+1)}/>
  {onExit&&<Button variant="quiet" title="غيّر الاتصال" onPress={onExit}/>}
 </SafeAreaView>;
 return <SessionShell {...props} pilotRecord={result.record}/>;
}

function initialSessionView(source,webStart,pilotRecord){
 if(source.generalPreview?.locked)return {destination:'trips',flow:source.generalSaved?false:{initial:nt.initialForm()}};
 if(source.travelerCase&&pilotRecord)return {destination:'trips',flow:false};
 if(source.calibrationReadOnly||source.calibrationRepair)return {destination:'trips',flow:false};
 if(source.calibrationLabel)return webStart;
 return source.operatorPilot?{destination:'trips',flow:false}:webStart;
}

function SessionShell({source,today,name,onExit,offlineStore,pilotRecord=null}){
 const webStart=initialSessionView(source,useWebStartState(),pilotRecord);
 const [fontsLoaded]=useFonts({IBMPlexSansArabic_400Regular,IBMPlexSansArabic_500Medium,IBMPlexSansArabic_600SemiBold,IBMPlexSansArabic_700Bold});
 const [offline,setOffline]=useState(null);// {savedAt} while showing the stored copy
 const [store,setStore]=useState(null);
 const [optedIn,setOptedIn]=useState(false);
 useEffect(()=>{
  if(!offlineStore)return;
  Promise.resolve(offlineStore).then(st=>{setStore(st);setOptedIn(st.optedIn())}).catch(()=>setStore(null));
 },[offlineStore]);
 const snapshotRef=React.useRef({models:{}});
 // #320: the request ID of a new trip still being built, kept per account on the device.
 const [pendingRecord,setPendingRecord]=useState(pilotRecord);
 const tab=source.pendingTab;
 useEffect(()=>{
  if(source.operatorPilot||!store?.loadPending)return;
  const local=nt.readPending(store.loadPending());
  setPendingRecord(local);
  if(!tab||local)return;
  let active=true;
  tab.read().then(text=>{
   if(!active||!text)return;
   const record=nt.readPending(text);
   // #607: a dated attempt is read back after a reload too, never sent again.
   if(record)setPendingRecord(record);
   else tab.clear();
  });
  return ()=>{active=false};
 },[store,tab,source.operatorPilot]);
 // «ما يهمّك الآن» (#411): ticks kept per account on the device, so reopening the app keeps them.
 const [checksText,setChecksText]=useState('');
 useEffect(()=>{try{setChecksText(store?.loadChecks?.()??'')}catch{setChecksText('')}},[store]);
 const toggleCheck=(tripId,itemId,done)=>{
  const next=cm.writeCheck(checksText,tripId,itemId,done);
  setChecksText(next);
  try{store?.saveChecks?.(next)}catch{/* device storage unavailable: the tick lasts until the app closes */}
 };
 // flexible: the exact flexible request body, so it is read back as sent (unified-fixture-client).
 const pending={record:pendingRecord,remember:(requestId,destination,flexible=null,dated=null)=>{
  const record=dated??(requestId?{...nt.pendingRecord(requestId,destination),...(flexible?{flexible:{body:flexible}}:{})}:null);
  setPendingRecord(record);
  const text=record&&JSON.stringify(record);
  try{if(record)store?.savePending(text);else store?.clearPending()}catch{/* device storage unavailable: the flow still works */}
  if(record)return tab?.save(text);
  tab?.clear();
 }};
 const persist=(patch)=>{
  snapshotRef.current={...snapshotRef.current,...patch,models:{...snapshotRef.current.models,...(patch.models??{})}};
  if(!store?.optedIn())return;
  try{store.save(JSON.stringify(om.buildSnapshot({...snapshotRef.current,savedAt:Date.now()})))}catch{/* storage full or unavailable: keep working online */}
 };
 const [data,setData]=useState(null),[error,setError]=useState(''),[dest,setDest]=useState(webStart.destination),[note,setNote]=useState('');
 const {opened,partial,program,setProgram,activeProgram}=useOpenedProgram();
 const [newTrip,setNewTrip]=useState(webStart.flow);
 const [flexTrip,setFlexTrip]=useState(null);// a saved flexible plan open in «رحلاتي»: {id,loading,view,error}
 // One transport object for the session, so a re-render never sends the flexible request again.
 const fixture=useMemo(()=>fx.fixtureApi(source),[source]);
 // #485: leaving «رحلة جديدة» (another tab, a trip, an action) once this attempt has a request
 // must not drop the draft: coming back reopens the same request, read back without a new search.
 // A record older than the flow being left belongs to an earlier attempt and is not reopened.
 const newTripOpenedAt=React.useRef(0);
 useEffect(()=>{if(newTrip&&!newTrip.resume)newTripOpenedAt.current=Date.now()},[newTrip]);
 useEffect(()=>{
  if(dest==='trips'&&!program)return;
  setNewTrip(t=>nt.reopenOnReturn(t,pendingRecord,newTripOpenedAt.current));
 },[dest,program]);
 const openVisit=async(item,dayId,tripId=program.tripId)=>{
  let offers=null;
  if(offline){setProgram(p=>({...p,visit:{itemId:item.id,dayId,offers:null}}));return}
  // offers is a proposed endpoint (C6, #65); a 404 just means no partner products yet.
  // album is proposed (#39): absence or failure never blocks the card.
  const album=source.get(`/trips/${tripId}/activities/${encodeURIComponent(item.activityId)}/album`).catch(()=>null);
  try{offers=await source.get(`/trips/${tripId}/activities/${item.activityId}/offers`)}catch(e){if(e.status!==404)setNote('تعذر تحميل خيارات الحجز')}
  setProgram(p=>({...p,visit:{itemId:item.id,dayId,offers,album:null}}));
  album.then(a=>a&&setProgram(p=>p?.visit?.itemId===item.id?{...p,visit:{...p.visit,album:a}}:p));
 };
 const readPartial=Platform.OS==='web'&&source.readPartial;
 const wholeOnly=typeof source.acceptWholeJob==='function';
 const readProgramModel=async(tripId,wholeRevision,summary,reviewedJourney)=>{
  const model=await source.get(`/trips/${tripId}/model`);
  if(!matchesTrip(model,tripId,snapshotRef.current.models?.[tripId],wholeRevision,reviewedJourney,wholeOnly))throw new Error('تعذّر التأكد من نسخة هذه الرحلة. أعد فتحها.');
  if(rv.isReferenceSummary(summary)&&model.revision<summary.revision)throw new Error('لم تصل أحدث نسخة من الرحلة. أعد فتحها من «رحلاتي».');
  return model;
 };
 const openPartial=target=>{
  if(target.error){setNote(target.error);return}
  setProgram({partial:target});
 };
 const openProgram=async(tripId,title,wholeRevision,reviewedJourney,list=data.trips.trips)=>{
  const t0=list.find(x=>x.id===tripId);
  if(source.travelerAnswer&&t0?.requestId===source.generalPreview.requestId){
   setNewTrip({answerTrip:t0});return;
  }
  const target=readPartial&&partialTarget(t0,tripId,offline);
  if(target){openPartial(target);return}
  if(offline){
   const stored=snapshotRef.current.models?.[tripId];
   if(stored?.referencePlan?.version===3&&source.readPartial){setNote('اتصل بالإنترنت للتحقق من سجل الموعد.');return}
   if(matchesTrip(stored,tripId,null,undefined,undefined,wholeOnly)){setProgram({tripId,title:title??t0?.destination??'',model:stored,dayId:null});return}
   setNote('لا توجد نسخة محفوظة من هذا البرنامج.');return;
  }
  try{setError('');
   const model=await readProgramModel(tripId,wholeRevision,t0,reviewedJourney);
   if(model.referencePlan?.version===3&&source.readPartial){setProgram({tripId,title:title??t0?.destination??'',model,dayId:null});return model}
   persist({models:{[tripId]:model}});
   // proposed endpoint: absent on servers that have not shipped it yet
   const [wishlist,gaps,requests]=await Promise.all([source.get(`/trips/${tripId}/wishlist`).catch(()=>null),source.get(`/trips/${tripId}/gaps`).catch(()=>null),source.get(`/trips/${tripId}/booking-requests`).catch(()=>null)]);
   setProgram({tripId,title:title??t0?.destination??'',model,dayId:null,wishlist,gaps,requests});return model}
  catch(e){setNote(e.status===404?'لا يتوفر برنامج لهذه الرحلة في المعاينة.':(e.message||'تعذر فتح البرنامج'))}
 };
 // «طلبات الحجز» on Trips → the activity card where the traveler decides (#196).
 const openBooking=async activityId=>{
  const tripId=data.focus?.id,model=tripId&&await openProgram(tripId);
  const day=model?.days?.find(d=>d.items.some(i=>i.activityId===activityId));
  if(!day)return;
  setProgram(p=>p&&{...p,dayId:day.id});
  await openVisit(day.items.find(i=>i.activityId===activityId),day.id,tripId);
 };
 // «يحتاج إجراء منك» (#411): every action opens where it is done (trips-actions.cjs decides where).
 const openDay=async(tripId,dayId)=>{
  const model=await openProgram(tripId);
  const found=ta.findDay(model??snapshotRef.current.models?.[tripId],dayId);
  if(found)setProgram(p=>p&&{...p,dayId:found});
  return found;
 };
 const actionHandlers={
  note:plan=>setNote(plan.note),
  inbox_review:plan=>{setDest('account');mail.account?.onReview(plan.inboxItemId)},
  account:()=>setDest('account'),
  activity:plan=>void openBooking(plan.activityId),
  recheck:(plan,tripId)=>void openDay(tripId,plan.dayId).then(id=>id&&recheckDay(id)).catch(()=>null),
  day:(plan,tripId)=>void openDay(tripId,plan.dayId).catch(()=>null),
  program:(_plan,tripId)=>void openProgram(tripId),
 };
 const runAction=action=>{
  const tripId=data.focus?.id;
  if(tripId)ta.runPlan(ta.planAction(action,{offline:!!offline,actions:data.actions?.items??[]}),actionHandlers,tripId);
 };
 const reloadRequests=()=>{
  const tripId=program?.tripId;
  source.get(`/trips/${tripId}/booking-requests`).then(requests=>{
   setProgram(p=>p?.tripId===tripId?{...p,requests}:p);
   setData(d=>d&&d.focus?.id===tripId?{...d,requests}:d);
  }).catch(()=>setNote('تعذر تحديث حالة طلب الحجز'));
 };
 const load=useCallback(async()=>{
  try{
   setError('');
   const trips=await source.get('/me/trips');
   const focus=nav.focusTrip(trips.trips);
   // Only the trip list is required (#411). Each other section loads beside it; a proposed route
   // that is absent (404/405, or 403 FIXTURE_OPERATION_BLOCKED on the device-test server) reads as
   // null, and any other failure is reported on its own tab without blocking Trips and Now.
   const get=path=>()=>source.get(path);
   const {values,unavailable}=await sl.loadOptional({
    actions:focus&&get(`/trips/${focus.id}/actions`),
    now:focus&&focus.readiness!=='draft'&&get(`/trips/${focus.id}/now`),
    draftModel:focus?.readiness==='draft'&&!readPartial&&get(`/trips/${focus.id}/model`),
    preferences:get('/me/preferences'),
    inbox:get('/me/booking-inbox'),
    requests:focus&&get(`/trips/${focus.id}/booking-requests`),
    flexible:get(`${fx.BASE}/trips`),
    // What produces results on this server (#633), for the label beside a flexible plan.
    health:get('/health'),
   });
   const {actions,preferences,inbox,requests,flexible,health}=values;
   const now=focus?values.now:{phase:'none'};
   setData({draftPlan:values.draftModel?.referencePlan,trips,actions,now,preferences,inbox,focus,requests,flexible:fx.savedList(flexible),resultSource:health?.providerResponses??null,unavailable});
   setOffline(null);
   persist({trips,actions,now,preferences});
   setDest(d=>d??nav.initialDestination(nav.phaseOf(focus)));
   return trips.trips;
  }catch(e){
   const snap=e.offline&&store?om.readSnapshot(store.load()):null;
   if(snap){
    const focus=nav.focusTrip(snap.data.trips.trips);
    snapshotRef.current={...snap.data};
    setData({trips:snap.data.trips,actions:snap.data.actions,now:snap.data.now??{phase:'none'},preferences:snap.data.preferences,inbox:null,focus});
    setOffline({savedAt:snap.savedAt});
    setDest(d=>d??nav.initialDestination(nav.phaseOf(focus)));
   }else{
    setError(e.message||'تعذر تحميل البيانات');
   }
  }
 },[source,store,readPartial]);
 useEffect(()=>{load()},[load]);
 useRecoveryFocus(source,load,setNewTrip);

 const views=useMemo(()=>data&&{
  trips:{...vm.tripsView({trips:data.trips,actions:data.actions,today,actionsUnavailable:data.unavailable?.includes('actions')}),bookingAttention:brm.attentionItems(data.requests)},
  now:vm.nowView({draftPlan:data.draftPlan,now:data.now,trip:data.focus,unavailable:data.unavailable?.includes('now')}),
  account:vm.accountView({preferences:data.preferences,inbox:data.inbox}),
 },[data,today]);

 const [placing,setPlacing]=useState(null);// {candidate,result,busy,error}
 const placementError=e=>{
  setPlacing(null);
  setNote(e?.status===404||e?.status===405?'اقتراح أفضل موعد غير متاح من الخادم بعد.':(e?.message||'تعذر حساب المواعيد'));
 };
 const openPlacement=(item,asked,current)=>{
  if(offline){setNote(om.BLOCKED);return}
  const candidate=wm.toCandidate(item);
  return wm.legacyPlacement(source,candidate,asked,current,
   result=>setPlacing({candidate,result,busy:false,error:null,wishItemId:item.id}),placementError);
 };
 // #605 (contract #682): «جد له وقتًا» by wishlist id; the server holds the visit hours. An older
 // server rejects the body (400/405): fall back to the candidate request it understands.
 // Only the latest request counts: a slower reply for another wish, a closed sheet or another trip
 // is ignored, so it never replaces the traveler's latest choice.
 const placeGate=React.useRef(null);
 placeGate.current??=wm.latestGate();
 const closePlacement=()=>{placeGate.current.cancel();setPlacing(null)};
 React.useLayoutEffect(()=>{
  const gate=placeGate.current;
  setPlacing(null);
  return ()=>gate.cancel();
 },[program?.tripId,program?.model?.revision,dest]);
 const searchWish=(item,initialQuery='')=>{
  closePlacement();
  setNote('');
  setSheet({kind:'wishSearch',item,initialQuery,tripId:program.tripId,baseRevision:program.wishlist.revision});
 };
 const openWishPlacement=(item,consent=false,list=program.wishlist)=>{
  if(offline){setNote(om.BLOCKED);return}
  if(source.wishSearch?.needsMatch(item.id)){searchWish(item);return}
  const current=placeGate.current.start();
  const asked={tripId:program.tripId,baseRevision:program.model.revision,wishlistRevision:list?.revision??0};
  setPlacing(p=>p?.wish?{...p,busy:true,error:null}:p);
  const body=wm.toPlacementRequest(item,asked,consent);
  source.post(`/trips/${asked.tripId}/placement-options`,body)
   .then(result=>{
    if(!current())return;
    // A reply for another trip, wish or revision is not this request's answer.
    if(result&&'evidenceStatus' in result&&!wm.answersRequest(result,item,asked)){
     placementError(new Error(wm.PLACEMENT_CHANGED));return;
    }
    if(!result||!('evidenceStatus' in result)){return openPlacement(item,asked,current)}
    setPlacing({wish:item,candidate:{title:item.title,place:item.place,duration:item.duration},result,busy:false,error:null,wishItemId:item.id});
   })
   .catch(e=>{
    if(!current())return;
    // Only an older server falls back: a current server that refuses the body says so by code.
    if((e.status===400&&e.body?.code!=='PLACEMENT_INPUT_INVALID')||e.status===405){return openPlacement(item,asked,current)}
    setPlacing(null);
    if(e.status===404||e.status===409){
     updateWishlist(()=>source.get(`/trips/${program.tripId}/wishlist`));
     reloadModel('تغيّرت قائمة الرغبات أو البرنامج؛ حدّثناهما. أعد المحاولة.');
     return;
    }
    setNote(e.message||'تعذر حساب المواعيد');
   });
 };
 const approvePlacement=optionId=>{
  if(offline){setNote(om.BLOCKED);return}
  const current=placeGate.current.start();
  setPlacing(p=>({...p,busy:true,error:null}));
  source.post(`/trips/${program.tripId}/placement-options/${optionId}/propose`,{baseRevision:program.model.revision})
   // The proposal is not saved yet: continue to its route review and approval (same flow as edits).
   .then(proposal=>{
    if(!current())return;
    if(!wm.matchesPlacement(proposal,placing,program)){placementError(new Error(wm.PLACEMENT_CHANGED));return}
    const atomic=placing.wish?{requestIds:{},baseRevision:program.model.revision,wishlistRevision:placing.result.wishlistRevision,wishItemId:placing.wish.id}:null;
    setEditFlow({kind:'place',activity:{title:placing.candidate.title,dayId:null},proposalId:proposal.id,wishItemId:placing.wishItemId,atomic});
    setPlacing(null);
   })
   .catch(e=>{
    if(current())setPlacing(p=>p&&{...p,busy:false,error:e?.status===409?'تغيّر البرنامج منذ حساب الخيارات؛ أعد المحاولة.':'تعذر إنشاء الاقتراح.'});
   });
 };
 const updateWishlist=request=>{
  if(offline){setNote(om.BLOCKED);return}
  const keep=wishlist=>{setProgram(p=>wm.withWishlist(p,wishlist,program.tripId));return wishlist};
  const refresh=()=>source.get(`/trips/${program.tripId}/wishlist`).then(keep).catch(()=>null);
  request().then(keep).catch(e=>{
   setNote(wm.wishlistError(e,program.wishlist));
   if(e.status===409)refresh();
  });
 };
 const addToWishlist=candidate=>{
  if(offline){setNote(om.BLOCKED);return}
  wm.addPlacementWish({source,program,candidate,searchWish,updateWishlist,onAdded:()=>{
   closePlacement();
   setNote('أُضيف إلى قائمة الرغبات.');
  }});
 };
 const removeFromWishlist=itemId=>updateWishlist(()=>source.delete(`/trips/${program.tripId}/wishlist/${encodeURIComponent(itemId)}?baseRevision=${program.wishlist?.revision??0}`));
 const findTime=itemId=>{
  const item=program.wishlist?.items.find(i=>i.id===itemId);
  if(item)openWishPlacement(item);
 };
 const [editing,setEditing]=useState(null);// {editor,saving,error}
 // One save path for toggles and editors: full profile, CAS on revision (contract Preferences).
 const savePreference=async(field,value)=>{
  if(offline){setNote(om.BLOCKED);return false}
  if(!data.preferences){setNote('تفضيلات السفر غير متاحة من الخادم بعد.');return false}
  try{
   const next=await source.put('/me/preferences',pm.applyEdit(data.preferences,field,value));
   setData(d=>({...d,preferences:next}));
   return true;
  }catch(e){
   const {message,reload}=pm.saveError(e);
   if(reload){
    try{
     const fresh=await source.get('/me/preferences');
     setData(d=>({...d,preferences:fresh}));
    }catch{
     // keep the last known profile; the message already explains the conflict
    }
   }
   setEditing(ed=>ed&&{...ed,saving:false,error:message});
   setNote(message);
   return false;
  }
 };
 const toggle=(id,value)=>{
  savePreference(id,value).catch(()=>setNote('تعذر حفظ التغيير.'));
 };
 // After an approved change: the saved program replaces the shown one (and its offline copy).
 const refreshGaps=(tripId,revision)=>{
  source.get(`/trips/${tripId}/gaps`).catch(()=>null).then(gaps=>{
   setProgram(p=>p!=null&&p.tripId===tripId&&p.model?.revision===revision?{...p,gaps}:p);
  });
 };
 const acceptRefresh=(tripId,model)=>applyRefresh({
  model,tripId,current:activeProgram.current,cached:snapshotRef.current.models?.[tripId],persist,setProgram,refreshGaps,
 });
 const reloadModel=message=>{
  const tripId=program.tripId;
  const failed=()=>{
   if(activeProgram.current?.tripId===tripId)setNote('تعذّر تحديث البرنامج. أعد فتح الرحلة للتحقق من التغيير.');
  };
  readProgramModel(tripId).then(model=>{
   if(acceptRefresh(tripId,model))setNote(message);
   else failed();
  }).catch(failed);
 };
 // Move/remove through a reviewed proposal (#35, #16); the trip reloads only after approval.
 const [editFlow,setEditFlow]=useState(null);// {kind,activity}
 const addOwn=()=>{
  if(offline){setNote(om.BLOCKED);return}
  setEditFlow({kind:'add',activity:{dayId:dm.dayProgramView({model:program.model,dayId:program.dayId,today}).dayId,title:''}});
 };
 const onActivityAction=a=>{
  if(!EDITS.has(a.id)){soon(a.label);return}
  if(offline){setNote(om.BLOCKED);return}
  const activity=editTarget(program.model,program.visit);
  if(activity)setEditFlow({kind:a.id,activity});
 };
 const recheckDay=dayId=>setEditFlow({kind:'recheck',activity:{dayId,title:''}});
 const finishEdit=message=>{
  const wishItemId=editFlow?.wishItemId,atomic=editFlow?.atomic;
  setEditFlow(null);
  // With the atomic approve the server already removed the wish in the same save; just re-read it.
  if(atomic)updateWishlist(()=>source.get(`/trips/${program.tripId}/wishlist`));
  else if(wishItemId)removeFromWishlist(wishItemId);
  reloadModel(message);
 };
 // المبيت المتعدد (#308): its own reviewed flow; the program reloads only after approval.
 const [sheet,setSheet]=useState(null);// {kind:'lodging'|'fixed',dayId?}
 React.useLayoutEffect(()=>{
  setSheet(active=>active?.kind==='wishSearch'?null:active);
 },[program?.tripId,dest,offline]);
 const finishWishSearch=list=>{
  if(list.tripId!==program.tripId)return;
  setSheet(null);
  setProgram(p=>wm.withWishlist(p,list,program.tripId));
  if(sheet.item){
   openWishPlacement(list.items.find(i=>i.id===sheet.item.id),false,list);
  }else setNote('أُضيف المكان إلى قائمة الرغبات.');
 };
 const openSheet=setSheet;// offline: the program gives no button (onLodging/onAddFixed null)
 const finishSheet=message=>{
  setSheet(null);
  reloadModel(message);
 };
 // «تأخرت» (#35): today's active re-plan for the focused trip.
 const [late,setLate]=useState(null);// {tripId,title,template,day}
 const openLate=()=>{
  if(offline){setNote(om.BLOCKED);return}
  loadLate(source,data.focus,Date.now()).then(setLate).catch(e=>setNote(e.message||'تعذر فتح إعادة الترتيب'));
 };
 const finishLate=message=>{setLate(null);setNote(message);load()};
 // A just-approved trip (#34): refresh the list, then open its program.
 const savedTrip=(tripId,title,draftOnly,wholeRevision,reviewedJourney)=>{
  setNewTrip(false);setNote(draftOnly?'حُفظت المسودة في «رحلاتي».':'حُفظت الرحلة.');
  if(readPartial||wholeRevision!==undefined){
   load().then(list=>openProgram(tripId,title,wholeRevision,reviewedJourney,list??[]));
   return;
  }
  load().then(()=>openProgram(tripId,title))
 };
 const {privacy,openPrivacy,closePrivacy,sendPrivacy,downloadExport}=usePrivacy({source,offline,setNote});
 const mail=useMail({source,data,offline,setNote,reload:load});
 const openEditor=id=>{
  if(id==='data'){openPrivacy();return}
  if(offline){setNote(om.BLOCKED);return}
  const editor=pm.editorFor(id);
  if(!editor){soon('هذا الإعداد');return}
  if(!data.preferences){setNote('تفضيلات السفر غير متاحة من الخادم بعد.');return}
  setEditing({editor,saving:false,error:null});
 };
 // Handlers given to components stay synchronous; the async save is started and settled here.
 const saveEditor=value=>{
  setEditing(ed=>({...ed,saving:true,error:null}));
  savePreference(editing.editor.field,value)
   .then(ok=>{
    if(ok){setEditing(null);setNote('حُفظ التفضيل.');}
   })
   .catch(()=>setEditing(ed=>ed&&{...ed,saving:false,error:'تعذر حفظ التغيير.'}));
 };
 const setOfflineOptIn=value=>{
  if(!store){setNote('الحفظ دون اتصال غير متاح على هذا الجهاز.');return}
  store.setOptIn(value);setOptedIn(value);
  if(value){persist({});setNote('ستُحفظ نسخة للقراءة دون اتصال على هذا الجهاز.')}else setNote('حُذفت النسخة المحلية.');
 };
 const soon=label=>setNote(`«${label}» يأتي في المرحلة التالية من التنفيذ.`);
 // «البداية» and «المزيد» open a new trip in «رحلاتي», where the flow and its draft live.
 const startTrip=offline||source.recoveredOriginal||source.calibrationRepair?null:({stage='hub',destination=''}={})=>{setNote('');setProgram(null);setFlexTrip(null);setDest('trips');setNewTrip(source.operatorPilot&&pendingRecord?{resume:pendingRecord}:{stage,destination})};
 const openFlexible=id=>{
  setNote('');setProgram(null);setNewTrip(false);setDest('trips');setFlexTrip({id,loading:true});
  fixture.read(id).then(t=>setFlexTrip({id,view:fx.savedView(t)}),e=>setFlexTrip({id,error:fx.errorView(e,'read').text}));
 };
 const flexibleSaved=()=>{pending.remember(null);setNewTrip(false);setNote('حُفظت الخطة المرنة في «رحلاتي». لا تواريخ ولا حجز بعد.');load()};
 // The home shortcut explicitly targets the list, even after a nested trips screen.
 const openTripList=()=>{
  setNote('');setProgram(null);setFlexTrip(null);setNewTrip(false);
  setSheet(null);setPlacing(null);setEditFlow(null);setDest('trips');
 };
 const homeAction=v=>{setNote('');if(v.action==='now'){setDest('now');return}if(v.action==='flexible'){openFlexible(v.tripId);return}setDest('trips');void openProgram(v.tripId)};

 const flowOpen=!!(sheet||placing||editFlow);// one full-screen flow at a time over the program
 const routeCheck=useRouteCheck(routeCheckTarget(program,source,today,!offline&&!(sheet||placing||editFlow)),today);
 if(!fontsLoaded||!data)return <ShellStatus {...{fontsLoaded,data,error,load,onExit,tab,store}}/>;
 const phase=nav.phaseOf(data.focus);
 const offlineReference=offlineSource(source);
 const refTrip=program&&rv.fromTripModel(program.model);
 const updatedReference=(model,message)=>{
  if(!acceptRefresh(program.tripId,model)){setNote('تعذّر التحقق من نسخة الرحلة. أعد فتحها.');return}
  setNote(message);
  load();
 };
 return <ResultSourceContext.Provider value={data.resultSource??null}><SafeAreaView style={s.safe}>
  {(source.preview||onExit)&&<View style={s.preview} role="banner"><Txt style={s.previewText}>{source.generalPreview?.label??(source.calibrationLabel?(source.calibrationBanner??'معايرة محلية · ناقل تجريبي دون إنفاق'):previewLabel(source.preview))}</Txt>{onExit&&<Txt accessibilityRole="button" onPress={()=>{tab?.clear();store?.clear();onExit()}} style={[s.previewText,{textDecorationLine:'underline'}]}>خروج</Txt>}</View>}
  {!source.calibrationReadOnly&&!source.calibrationRepair&&<ShellHeader active={dest==='more'||dest==='account'} onMore={()=>{setNote('');setDest('more')}}/>}
  <View style={{flex:1}} role="main">
   {offline&&<View style={{padding:12}} role="status"><Banner text={`${om.freshness(offline.savedAt,Date.now())} · ${om.OFFLINE_NOTE}`}/></View>}
   {note!==''&&<View style={{padding:12}} role="status"><Banner tone="info" text={note}/></View>}
   {!offline&&sl.unavailableNote(data.unavailable,dest)&&<View style={s.partial} role="status"><Banner text={sl.unavailableNote(data.unavailable,dest)}/><Button variant="outline" title="أعد المحاولة" onPress={load}/></View>}
   {dest==='trips'&&program&&placing&&<PlacementSheet {...{placing,program,approvePlacement,closePlacement,openWishPlacement,addToWishlist}}/>}
   {dest==='trips'&&program&&editFlow&&<EditFlow kind={editFlow.kind} activity={editFlow.activity} model={program.model} locality={program.title} api={editApi(source,program.tripId,editFlow.atomic)} proposalId={editFlow.proposalId}
     onDone={finishEdit} onCancel={()=>setEditFlow(null)}/>}
   {dest==='trips'&&program&&sheet&&<ProgramSheet sheet={sheet} program={program} source={source} inbox={data.inbox} onDone={finishSheet} onWishSaved={finishWishSearch} onCancel={()=>setSheet(null)}/>}
   {dest==='trips'&&program?.visit&&!flowOpen&&<ActivityScreen view={am.activityView({model:program.model,dayId:program.visit.dayId,itemId:program.visit.itemId,offers:program.visit.offers})} album={albm.albumView(program.visit.album)} request={offline?null:requestFor(program,source,reloadRequests)}
     onBack={()=>setProgram(p=>({...p,visit:null}))} onAction={onActivityAction} onError={setNote}/>}
   {dest==='trips'&&partial&&<ScrollView contentContainerStyle={s.partial}>
    <PartialDraft key={partial.tripId+':'+partial.revision} read={offline?offlinePartial:readPartial}
     tripId={partial.tripId} revision={partial.revision} onBack={()=>setProgram(null)}/>
   </ScrollView>}
   {dest==='trips'&&program&&refTrip&&<ScreenBoundary key={program.tripId} onBack={()=>setProgram(null)}><ReferenceTrip onBegin={()=>setNote('')} source={offline?offlineReference:source} onUpdated={updatedReference} program={program} plan={refTrip.plan} onBack={()=>setProgram(null)} onOpenUrl={setNote}/></ScreenBoundary>}
   {dest==='trips'&&program&&!refTrip&&!program.visit&&!flowOpen&&<DayScreen view={rck.withCheck(dm.dayProgramView({model:program.model,dayId:program.dayId,today}),routeCheck)} tripTitle={program.title}
     onSelectDay={dayId=>setProgram(p=>({...p,dayId}))} onBack={()=>setProgram(null)} onOpenVisit={item=>openVisit(item,dm.dayProgramView({model:program.model,dayId:program.dayId,today}).dayId)} onAdd={addOwn}
     wishlist={program.wishlist?wm.wishlistView(program.wishlist):null} onFindTime={findTime} {...wishSearchProps(source,offline,searchWish)} onRemoveWish={removeFromWishlist}
     gaps={mm.gapsView(program.gaps,Date.now(),dm.dayProgramView({model:program.model,dayId:program.dayId,today}).dayId,program.tripId)} onOpenUrl={u=>openExternal(u,setNote)}
     {...lodgingProps(program.model,dm.dayProgramView({model:program.model,dayId:program.dayId,today}).dayId,!offline&&openSheet)}
     {...recheckProps(program.model,dm.dayProgramView({model:program.model,dayId:program.dayId,today}).dayId,today,!offline&&recheckDay)}/>}
   {dest==='trips'&&!program&&flexTrip&&<FlexibleTrip trip={flexTrip} onBack={()=>setFlexTrip(null)}/>}
   {dest==='trips'&&!opened&&!flexTrip&&<TripsArea onBegin={()=>setNote('')} newTrip={newTrip} setNewTrip={setNewTrip} offline={offline} source={source} view={views.trips} onRefresh={load} onOpen={id=>openProgram(id)} onSaved={savedTrip} mail={mail} onOpenBooking={openBooking} pending={pending} {...tripActions(offline,data.focus,runAction,openFlexible,fixture)} onForward={()=>setDest('account')} account={tr.accountFromPrefs(data.preferences)}
     flexible={data.flexible??[]} onFlexibleSaved={flexibleSaved}/>}
   {dest==='home'&&<HomeScreen view={hm.homeView({focus:data.focus,today,flexible:data.flexible??[]})} onAction={homeAction} onStart={startTrip} onTrips={openTripList} {...homeBookingProps(offline,mail,openTripList,setNewTrip)} onForward={()=>setDest('account')}/>}
   {(dest==='assistant'||dest==='explore')&&<SoonTab key={dest} id={dest} onStart={startTrip}/>}
   {dest==='more'&&<MoreScreen onAccount={()=>setDest('account')} onStart={startTrip} onClose={()=>setDest('home')}/>}
   {dest==='now'&&<NowArea late={late} nowView={views.now} source={source} onLate={data.focus&&openLate} onDone={finishLate} onCancel={()=>setLate(null)}
     {...checklistProps(data.focus,checksText,toggleCheck)}/>}
   {dest==='account'&&editing&&!privacy&&<PreferenceEditor key={editing.editor.id+(data.preferences?.revision??0)} editor={editing.editor} value={data.preferences?.[editing.editor.field]??null}
     saving={editing.saving} error={editing.error} onSave={saveEditor} onCancel={()=>setEditing(null)}/>}
   {dest==='account'&&privacy&&<PrivacyArea privacy={privacy} preview={!!source.preview} closePrivacy={closePrivacy} sendPrivacy={sendPrivacy} downloadExport={downloadExport}/>}
   {dest==='account'&&!editing&&!privacy&&<AccountScreen view={views.account} name={name} error={error} onToggle={toggle} onOpen={openEditor}
     offlineInfo={offlineDetails(store,optedIn,offline)} onOfflineToggle={setOfflineOptIn}
     mail={mail.account}
     onCopyAddress={a=>Clipboard.setStringAsync(a).then(()=>setNote('نُسخ العنوان')).catch(()=>setError('تعذر النسخ'))}/>}
   {/* Assistant button returns when the assistant exists; no button that only says «المرحلة التالية». */}
  </View>
  {!source.calibrationReadOnly&&!source.calibrationRepair&&<TabBar active={dest} onSelect={d=>{setNote('');setDest(d)}} badge={tabBadge(phase,views.trips.badge)} live={nav.isLive(phase)}/>}
 </SafeAreaView></ResultSourceContext.Provider>;
}
const s=StyleSheet.create({
 safe:{flex:1,backgroundColor:c.bg,paddingTop:Platform.OS==='android'?24:0},
 center:{flex:1,alignItems:'center',justifyContent:'center',gap:12,padding:24,backgroundColor:c.bg},
 partial:{padding:12,gap:8},
 preview:{backgroundColor:c.warnBg,paddingHorizontal:12,paddingVertical:6,flexDirection:'row-reverse',justifyContent:'space-between'},
 previewText:{color:c.warnFg,fontSize:12},
});
