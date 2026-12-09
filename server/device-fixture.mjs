import {searchPlaces} from './providers.mjs';
// Device acceptance sandbox: no .env, production DB, credentials or real fetch.
import {createServer as createHttpServer} from 'node:http';
import {createServer as createHttpsServer} from 'node:https';
import {randomBytes} from 'node:crypto';
import {createServer} from './index.mjs';
import {openOwnedStore} from './owned-store.mjs';
import {createDeviceReturnPreview,returnPlanFixturePath} from './return-plan-fixture-http.mjs';
const DAY=86400000;
const fail=code=>Object.assign(Error(code),{code});
export const FIXTURE_TOKEN_PREFIX='rihla-fixture-';
export function privateIPv4(s){
 if(typeof s!=='string'||!/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(s))return false;
 const a=s.split('.').map(Number);return a.every(n=>n<=255)&&(a[0]===10||a[0]===172&&a[1]>=16&&a[1]<=31||a[0]===192&&a[1]===168);
}
export function fixtureToken(){return FIXTURE_TOKEN_PREFIX+randomBytes(24).toString('hex')}
export function fixtureBinding(host,tls){
 if(host==='127.0.0.1'&&!tls)return {host,secure:false};
 if(privateIPv4(host)&&tls?.key&&tls?.cert)return {host,secure:true};
 throw fail('FIXTURE_BINDING_REJECTED');
}
const names=['حديقة الاختبار','مركز الثقافة التجريبي','ورشة الاختبار'];
const places=['fixture-park','fixture-museum','fixture-workshop'];
const point={latitude:42.0,longitude:2.0};
const response=x=>new Response(JSON.stringify(x),{headers:{'Content-Type':'application/json'}});
export async function fixtureFetch(url,options){
 if(options?.method!=='POST')throw fail('FIXTURE_EXTERNAL_CALL_REJECTED');
 const b=JSON.parse(options.body);
 if(url==='https://places.googleapis.com/v1/places:searchText'){
  const center=b.locationBias?.circle?.center??point;
  const match=typeof b.textQuery==='string'?/^(fixture-[A-Za-z0-9_-]+)(?:\s|$)/.exec(b.textQuery):null;
  const preparing=b.pageSize===20;
  const matches=match?[{id:match[1],name:preparing?match[1]:match[1]+' (اصطناعي)'}]:names.map((name,i)=>({id:places[i],name:name+' (اصطناعي)'}));
  return response({places:matches.map((p,i)=>({id:p.id,displayName:{text:p.name},formattedAddress:'عنوان اصطناعي — ليس مكانًا حقيقيًا',location:{latitude:Math.min(90,center.latitude+.001*i),longitude:center.longitude}}))});
 }
 if(url==='https://routes.googleapis.com/directions/v2:computeRoutes'){
  if(!['WALK','DRIVE','TRANSIT'].includes(b.travelMode))throw fail('FIXTURE_ROUTE_INVALID');
  if(b.travelMode==='TRANSIT'){
   const ms=Date.parse(b.departureTime);if(!Number.isFinite(ms))throw fail('FIXTURE_ROUTE_INVALID');
   return response({routes:[{duration:'600s',distanceMeters:900,legs:[{steps:[{travelMode:'TRANSIT',transitDetails:{stopDetails:{departureStop:{name:'محطة اختبار أ'},arrivalStop:{name:'محطة اختبار ب'},departureTime:new Date(ms+60000).toISOString(),arrivalTime:new Date(ms+600000).toISOString()},transitLine:{nameShort:'اختبار T1'}}}]}]}]});
  }
  const longWalk=b.travelMode==='WALK'&&b.origin?.placeId==='fixture-base'&&b.destination?.placeId==='fixture-long-walk';
  return response({routes:[{duration:longWalk?'3000s':'300s',distanceMeters:longWalk?4000:300}]});
 }
 throw fail('FIXTURE_EXTERNAL_CALL_REJECTED');
}
export async function fixtureResearch(input){
 const start=Date.parse(input.startDate),end=Date.parse(input.endDate),activities=[];
 // Explicit, repeatable scenario for traveler acceptance on both phones.
 // All names, locations, opening windows and provider durations are synthetic.
 if(input.destination==='اختبار رحلة متكاملة'&&end-start===2*DAY){
  const dates=Array.from({length:3},(_,i)=>new Date(start+i*DAY).toISOString().slice(0,10));
  const card=(id,name,place,date,window={start:'09:30',end:'17:00'})=>({id,name,place,status:'tentative_review_window',planningVisitMinutes:30,planningWindows:{[date]:window},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]},issues:[],fields:[]});
  return {status:'synthetic_fixture',activities:[
   card('journey-park','حديقة اختبار الرحلة','fixture-park',dates[0]),
   card('journey-museum','متحف اختبار الرحلة','fixture-long-walk',dates[0]),
   card('journey-workshop','ورشة اختبار الرحلة','fixture-workshop',dates[1]),
   card('journey-market','سوق اختبار الرحلة','fixture-market',dates[2])
  ],preview:{trip:{days:[]}}};
 }
 for(let i=0;i<=Math.round((end-start)/DAY);i++){
  const date=new Date(start+i*DAY).toISOString().slice(0,10);
  for(let j=0;j<Math.min(3,Math.floor(18/(1+(end-start)/DAY)));j++)activities.push({id:'fixture-'+i+'-'+j,name:names[j]+' — يوم '+(i+1),place:places[j],status:'tentative_review_window',planningVisitMinutes:30,planningWindows:{[date]:{start:'09:00',end:'20:00'}},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]},issues:[],fields:[]});
 }
 return {activities,preview:{trip:{days:[]}},status:'synthetic_fixture'};
}
// Only fixture-generated activity evidence, never user-entered lodging or bookings.
export async function preparedFixtureResearch(input){
 const result=await fixtureResearch(input);
 for(const card of result.activities){
  card.identity={activityId:card.id,venueName:card.place,locationStatus:'published_point_review_required',issues:[],venueObservations:[{name:card.place,point,pointKind:'published_location_not_verified_entrance',sources:[{url:'https://example.invalid/'+card.id}]}]};
 }
 return result;
}
export function seedFixture(store,now=Date.now()){
 const date=new Date(now+2*DAY).toISOString().slice(0,10);
 const trip={id:'fixture-trip',revision:1,days:[{id:'d1',date,zone:'Europe/Madrid',start:540,end:1080,startPlace:'fixture-base',endPlace:'fixture-base',mode:'walk',activities:[{id:'fixture-a',title:names[0],place:places[0],start:600,duration:30},{id:'fixture-b',title:names[1],place:places[1],start:720,duration:45,fixed:true,bookingKey:'["fixture","synthetic-booking"]',bookingEvidence:'user'}]},{id:'d2',date:new Date(now+3*DAY).toISOString().slice(0,10),zone:'Europe/Madrid',start:540,end:1080,startPlace:'fixture-base',endPlace:'fixture-base',mode:'walk',activities:[{id:'fixture-c',title:names[2],place:places[2],start:660,duration:30}]}],routes:[]};
 store.create(trip);return trip;
}
function seedReturnFixture(store,now){
 const date=new Date(now+3*DAY).toISOString().slice(0,10),place='فندق اختبار العودة';
 const trip={id:'fixture-return-trip',revision:1,destination:'اختبار العودة',routes:[],days:[{id:'return-day',date,zone:'Europe/Madrid',start:540,end:1080,startPlace:place,endPlace:place,mode:'walk',activities:[]}]};
 store.create(trip);
 if(!store.saveRouteReviewed({...trip,revision:2},1,[],'fixture-return-seed',['return-day'],[{dayId:'return-day',stopId:'$end',label:place,placeId:'fixture-last-hotel'}]))throw fail('FIXTURE_RETURN_SEED_FAILED');
 store.replacePreferences({...store.getPreferences(),homeBase:{city:'مدينة اختبار العودة',country:'بلد اصطناعي'}});
}
export function createFixtureServer({host='127.0.0.1',tls,token=fixtureToken(),now=Date.now(),bookingChanges=false,returnPlanPreview=false}={}){
 const binding=fixtureBinding(host,tls);
 if(typeof bookingChanges!=='boolean')throw fail('FIXTURE_BOOKING_MODE_INVALID');
 if(typeof returnPlanPreview!=='boolean')throw fail('FIXTURE_RETURN_MODE_INVALID');
 if(!/^rihla-fixture-[a-f0-9]{48}$/.test(token))throw fail('FIXTURE_TOKEN_INVALID');
 // Separate in-memory database; no path accepted.
 // One synthetic owner, bound to the random fixture token, never a real account.
 const store=openOwnedStore(':memory:',{ownerId:'device-fixture'});
 let live=true;
 try{
  seedFixture(store,now);
  if(returnPlanPreview)seedReturnFixture(store,now);
  const returnPreview=createDeviceReturnPreview({token,store,isLive:()=>live,enabled:returnPlanPreview});
  // This string only satisfies the adapter's configuration check. It is
  // never a valid key and every outbound call is intercepted.
  const inner=createServer({store,requestAuthorized:()=>live,env:{GOOGLE_MAPS_API_KEY:'synthetic-not-a-provider-key'},fetcher:fixtureFetch,token,generationResearcher:preparedFixtureResearch,generationPlaceSearch:searchPlaces,generationModelBudgetProfile:'expanded_v1'});
  const handler=inner.listeners('request')[0];
  const handle=(req,res)=>{
   const path=req.url?.split('?')[0];
   if(req.method==='GET'&&path==='/health'){
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({status:'ok',mode:'synthetic-device-fixture',fixture:true,openaiConfigured:false,mapsConfigured:false,providerResponses:'synthetic',database:'memory',bookingChanges}));return;
   }
   if(returnPlanFixturePath(path??''))return returnPreview(req,res);
   // The mock never executes raw research, external source inspection,
   // mail, payment, usage-status or booking import.
   if(!(/^\/trips(?:\/|$)/.test(path??'')||/^\/itineraries(?:\/|$)/.test(path??'')||req.method==='GET'&&path==='/me/trips'||['/discover/nearby','/places/preview','/routes/preview'].includes(path))||/\/bookings$/.test(path??'')||(!bookingChanges&&/\/(?:booking-preview|booking-accept)$/.test(path??''))){
    res.writeHead(403,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({error:'FIXTURE_OPERATION_BLOCKED',message:'هذه العملية غير متاحة في بيئة الاختبار الاصطناعية'}));return;
   }
   handler(req,res);
  };
  const server=binding.secure?createHttpsServer({key:tls.key,cert:tls.cert,minVersion:'TLSv1.2'},handle):createHttpServer(handle);
  server.requestTimeout=120000;server.headersTimeout=15000;
  server.on('close',()=>{live=false;store.close()});
  return {server,token,host:binding.host,secure:binding.secure};
 }catch(e){store.close();throw e}
}
