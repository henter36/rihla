// Trusted session guard for an account-scoped server adapter. The original
// session token stays in request-local server memory, not in a trip or audit.
import {AsyncLocalStorage} from 'node:async_hooks';
export function createSessionScope({resolve,ownerId}){
 if(typeof resolve!=='function'||typeof ownerId!=='string'||!ownerId){
  throw Error('SESSION_SCOPE_INVALID');
 }
 const scope=new AsyncLocalStorage();
 function authorized(){
  const token=scope.getStore();
  if(typeof token!=='string'){
   return false;
  }
  try{return resolve(token)?.id===ownerId}catch{return false}
 }
 function assertLive(){
  if(!authorized()){
   throw Object.assign(Error('انتهت الجلسة أو أُلغي تفويضها'),{status:401,code:'SESSION_NOT_LIVE'});
  }
 }
 // Every storage operation revalidates after asynchronous work and before
 // touching account-owned data. Closing the store is an operator action.
 function guardStore(store){
  const entries=Object.entries(store).filter(([name])=>name!=='close');
  if(entries.some(([,fn])=>typeof fn!=='function')){
   throw Error('SESSION_STORE_INVALID');
  }
  return Object.freeze(Object.fromEntries(entries.map(([name,fn])=>[name,(...args)=>{
   assertLive();
   return fn(...args);
  }])));
 }
 return Object.freeze({authorized,assertLive,guardStore,run:(token,fn)=>scope.run(token,()=>{assertLive();return fn()})});
}
