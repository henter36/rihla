// Proposed association routes exercised only in the explicit loopback fixture.
// They are not exposed in the ordinary traveler router or a live mail ingress.
import {readOwnerJson,sendOwnerJson as send} from './owner-http-json.mjs';
const pattern=/^\/me\/booking-inbox\/([^/]*)\/association(?:\/(unlink))?$/;
const fail=(code,status)=>Object.assign(new Error(code),{code,status});
export const bookingAssociationFixturePath=path=>pattern.test(path);
function itemId(raw){
 try{return decodeURIComponent(raw)}catch{throw fail('BOOKING_ASSOCIATION_INPUT_INVALID',400)}
}
function unlinkInput(id,input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==3||!['associationRevision','reviewToken','confirm'].every(k=>Object.hasOwn(input,k)))throw fail('BOOKING_ASSOCIATION_INPUT_INVALID',400);
 return {id,associationRevision:input.associationRevision,reviewToken:input.reviewToken,confirm:input.confirm};
}
async function execute(req,scope,store){
 if(req.url.includes('?'))throw fail('BOOKING_ASSOCIATION_INPUT_INVALID',400);
 const match=pattern.exec(req.url);
 if(!match)throw fail('NOT_FOUND',404);
 const [,raw,action]=match,id=itemId(raw);
 if(req.method==='GET'&&!action)return store.readBookingAssociation(id);
 if(req.method!=='POST'||action!=='unlink')throw fail('NOT_FOUND',404);
 const input=await readOwnerJson(req,{tooLarge:'BOOKING_ASSOCIATION_TOO_LARGE',invalid:'BOOKING_ASSOCIATION_INPUT_INVALID'});
 scope.assertLive();
 return store.unlinkBookingAssociation(unlinkInput(id,input));
}
export async function handleBookingAssociationFixture(req,res,scope,rawStore){
 try{
  const result=await execute(req,scope,scope.guardStore(rawStore));
  scope.assertLive();
  send(res,200,result);
 }catch(e){
  if(!scope.authorized())return send(res,401,{error:'SESSION_NOT_LIVE'});
  const status=[400,404,409,413].includes(e?.status)?e.status:503;
  const code=typeof e?.code==='string'&&/^(?:BOOKING_(?:ASSOCIATION|REVIEW)_[A-Z_]+|NOT_FOUND)$/.test(e.code)?e.code:'BOOKING_ASSOCIATION_UNAVAILABLE';
  send(res,status,{error:code});
 }
}
