// Proposed #383 endpoint in explicit synthetic owner/device fixtures.
// No network adapter, real provider credentials, or public route is enabled.
import {readOwnerJson,sendOwnerJson as send} from './owner-http-json.mjs';
import {createReturnPlanService} from './return-plan-service.mjs';
import {configuredReturnDefaults} from './return-plan-config.mjs';
import {timingSafeEqual} from 'node:crypto';
import {createSessionScope} from './session-scope.mjs';
const pattern=/^\/trips\/([^/]*)\/return-plan-preview$/;
const fail=(code,status)=>Object.assign(new Error(code),{code,status});
export const returnPlanFixturePath=path=>pattern.test(path);
function tripId(raw){
 try{return decodeURIComponent(raw)}catch{throw fail('RETURN_INPUT_INVALID',400)}
}
function syntheticService(clock,signal){
 const lookupPlace=async ({placeId})=>{
  signal.throwIfAborted();
  return /^fixture-[A-Za-z0-9_-]+$/.test(placeId)?{placeId,label:'مكان اختبار اصطناعي'}:null;
 };
 const route=async input=>{
  signal.throwIfAborted();
  const result={status:'provider_response',source:'Synthetic fixture',retrievedAt:new Date(clock()).toISOString(),durationMinutes:15,distanceMeters:1000};
  if(input.mode!=='transit')return result;
  // Synthetic timetable, not a real timetable or a live provider response.
  const arrival=input.arrivalTime===undefined?Date.parse(input.departureTime)+40*60000:Date.parse(input.arrivalTime);
  const departure=arrival-30*60000;
  if(!Number.isFinite(arrival)||departure<=clock())return null;
  return {...result,durationMinutes:30,legs:[{steps:[{travelMode:'TRANSIT',transitDetails:{stopDetails:{departureStop:{name:'محطة اختبار أ'},arrivalStop:{name:'محطة اختبار ب'},departureTime:new Date(departure).toISOString(),arrivalTime:new Date(arrival).toISOString()}}}]}]};
 };
 const lookupAirport=async ({airport,terminal})=>{
  signal.throwIfAborted();
  return airport==='MAD'&&terminal===null?[{airport,terminal,zone:'Europe/Madrid',placeId:'fixture-airport-mad',label:'مطار اختبار اصطناعي',sourceUrl:'https://example.invalid/fixture-airport'}]:[];
 };
 const lookupHomeBase=async ({city,country})=>{
  signal.throwIfAborted();
  return city==='مدينة اختبار العودة'&&country==='بلد اصطناعي'?{city,country,placeId:'fixture-home-city',label:'مدينة اختبار العودة (اصطناعية)'}:null;
 };
 return createReturnPlanService({lookupPlace,lookupAirport,lookupHomeBase,route,defaults:configuredReturnDefaults({})});
}
async function execute(req,{scope,store,clock,signal}){
 if(req.url.includes('?'))throw fail('RETURN_INPUT_INVALID',400);
 const match=pattern.exec(req.url);
 if(!match||req.method!=='POST')throw fail('NOT_FOUND',404);
 const id=tripId(match[1]);
 const input=await readOwnerJson(req,{tooLarge:'RETURN_INPUT_TOO_LARGE',invalid:'RETURN_INPUT_INVALID'});
 scope.assertLive();
 signal.throwIfAborted();
 return syntheticService(clock,signal).evaluate(scope.guardStore(store),id,input);
}
export async function handleReturnPlanFixture(req,res,{scope,store,clock}){
 const controller=new AbortController();
 const onClose=()=>controller.abort();
 res.once('close',onClose);
 try{
  const result=await execute(req,{scope,store,clock,signal:controller.signal});
  scope.assertLive();
  send(res,200,result);
 }catch(e){
  if(!scope.authorized())return send(res,401,{error:'SESSION_NOT_LIVE'});
  const status=[400,404,409,413].includes(e?.status)?e.status:503;
  const code=typeof e?.code==='string'&&/^(?:RETURN_[A-Z_]+|NOT_FOUND)$/.test(e.code)?e.code:'RETURN_UNAVAILABLE';
  send(res,status,{error:code});
 }finally{res.off('close',onClose)}
}

// Device sandbox only: one in-memory synthetic owner and its random fixture token.
// The production router and real accounts never call this adapter.
export function createDeviceReturnPreview({token,store,isLive,enabled,clock=Date.now}){
 const secret=Buffer.from('Bearer '+token);
 const scope=createSessionScope({resolve:value=>isLive()&&value===token?{id:'device-fixture'}:null,ownerId:'device-fixture'});
 return (req,res)=>{
  const given=Buffer.from(req.headers.authorization??'');
  if(!isLive()||req.headersDistinct.authorization?.length!==1||given.length!==secret.length||!timingSafeEqual(given,secret))return send(res,401,{error:'UNAUTHORIZED'});
  if(!enabled)return send(res,404,{error:'RETURN_PREVIEW_DISABLED'});
  return scope.run(token,()=>handleReturnPlanFixture(req,res,{scope,store,clock}));
 };
}
