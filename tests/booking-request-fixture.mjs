import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';
import {openSessions} from '../server/account-sessions.mjs';

export const start=Date.UTC(2027,0,1,8);
export const terms=Object.freeze({
 recipientId:'restaurant',serviceType:'restaurant',serviceId:'dinner',
 date:'2027-01-15',zone:'Europe/Madrid',minute:1140,windowStart:1080,
 windowEnd:1200,party:3,maxPrice:Object.freeze({minor:0,currency:'EUR'})
});
export function trip(id){
 const day={id:'d1',date:terms.date,zone:terms.zone,start:540,end:1320,
  startPlace:'Base',endPlace:'Base',mode:'walk',activities:[]};
 return {id,revision:1,days:[day],routes:[]};
}
export function setup(t,{messageCrypto}={}){
 const root=mkdtempSync(join(tmpdir(),'rihla-booking-fixture-'));
 const path=join(root,'db.sqlite'),handles=[];
 let now=start;
 const clock=()=>now;
 t.after(()=>{
  for(const resource of handles.toReversed()){resource.close()}
  rmSync(root,{recursive:true,force:true});
 });
 const sessions=openSessions(path,{clock});
 handles.push(sessions);
 function open(ownerId){
  const store=openOwnedStore(path,{ownerId,clock,messageCrypto});
  handles.push(store);
  return store;
 }
 const owners=['A','B'].map(owner=>{
  sessions.provision(owner);
  const store=open(owner);
  store.create(trip(owner.toLowerCase()));
  return store;
 });
 return {a:owners[0],b:owners[1],open,root,path,handles,clock,advance:ms=>{now+=ms}};
}
export function create(store,id='r1',overrides={}){
 return store.createBookingRequest({id,tripId:'a',tripRevision:1,terms,...overrides});
}
export function approve(store,id='r1'){
 return store.approveBookingRequest(id,{expectedRevision:1,confirm:true,expiresAt:start+60000});
}
