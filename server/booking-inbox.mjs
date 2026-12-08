// Internal synthetic ingress. Only an authenticated receiving adapter may
// supply its validated envelope and immutable delivery ID. No public route,
// live provider, sender verification or MIME parser is installed here.
import {extractUnstructuredBookingMail} from './booking-mail-model.mjs';
import {createHmac,randomUUID} from 'node:crypto';
import {resolveBookingMailRecipient} from './booking-mail-aliases.mjs';
import {extractStructuredBookingMail} from './booking-mail-extraction.mjs';
import {bookingTripSuggestion} from './booking-trip-suggestion.mjs';
import {bookingReviewAccess} from './booking-review.mjs';
import {bookingFactIdentity} from './booking-fact-identity.mjs';
import {proposeBookingAssociation} from './booking-association.mjs';
import {findRegisteredBooking} from './booking-duplicate-match.mjs';
import {initializeBookingPlaceEvidence,bookingPlaceEvidenceAccess,insertReceivedBookingPlaceEvidence} from './booking-place-evidence-store.mjs';
const fail=(code,status)=>Object.assign(Error(code),{code,status});
const bounded=(x,n)=>typeof x==='string'&&x.length>0&&x.length<=n&&!/[\x00-\x1f\x7f]/.test(x);
const time=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000;
const channel=x=>['forward','gmail','outlook'].includes(x);
const hash=(key,scope,value)=>createHmac('sha256',key).update(JSON.stringify([scope,value])).digest('hex');
const DAY=86400000;
export function initializeBookingInbox(db){
 db.exec(`CREATE TABLE IF NOT EXISTS owned_booking_mail_deliveries(
 owner_id TEXT NOT NULL, delivery_key TEXT NOT NULL, received_at INTEGER NOT NULL,
 PRIMARY KEY(owner_id,delivery_key));
 CREATE TABLE IF NOT EXISTS owned_booking_inbox(
 owner_id TEXT NOT NULL,id TEXT NOT NULL,trip_id TEXT,received_at INTEGER NOT NULL,
 dedup_key TEXT NOT NULL,body TEXT NOT NULL,
 PRIMARY KEY(owner_id,id),UNIQUE(owner_id,dedup_key),
 FOREIGN KEY(owner_id,trip_id) REFERENCES owned_trips(owner_id,id) ON DELETE CASCADE);
 CREATE INDEX IF NOT EXISTS owned_booking_inbox_received ON owned_booking_inbox(owner_id,received_at);
 CREATE INDEX IF NOT EXISTS owned_booking_delivery_received ON owned_booking_mail_deliveries(owner_id,received_at);`);
 initializeBookingPlaceEvidence(db);
}
export function bookingInboxAccess(db,ownerId,{clock=Date.now}={}){
 return Object.freeze({
  ...bookingReviewAccess(db,ownerId,{clock}),
  ...bookingPlaceEvidenceAccess(db,ownerId),
  listBookingInboxItems(){
   const rows=db.prepare('SELECT trip_id,body FROM owned_booking_inbox WHERE owner_id=? ORDER BY received_at DESC,id LIMIT 500').all(ownerId);
   if(!rows.length){return []}
   const items=rows.map(row=>({tripId:row.trip_id,item:JSON.parse(row.body)}));
   const windows=db.prepare("SELECT json_extract(body,'$.trip.days[0].date') AS startDate,json_extract(body,'$.trip.days[#-1].date') AS endDate FROM owned_trips WHERE owner_id=?").all(ownerId);
   return items.map(({tripId,item})=>({...item,tripSuggestion:item.duplicateOf||(item.association&&item.association.state!=='unmatched')?null:bookingTripSuggestion(item,{tripId,windows,items,now:clock()})}));
  }
 });
}
function validatedEnvelope(envelope){
 if(!envelope||!channel(envelope.channel)||!bounded(envelope.deliveryId,256)||!bounded(envelope.recipient,254)||typeof envelope.html!=='string'||Buffer.byteLength(envelope.html)>256*1024){throw fail('BOOKING_MAIL_ENVELOPE_INVALID',400)}
 return envelope;
}
function preview(candidate,receivedAt,id){
 const extracted=candidate?.extracted??null,state=candidate?.reservationState??'unknown';
 const label={reported_confirmed:'تأكيد مذكور في الرسالة',reported_cancelled:'إلغاء مذكور في الرسالة',reported_pending:'حجز قيد الانتظار',unknown:'حالة غير متحققة'}[state];
 return {id,receivedAt:new Date(receivedAt).toISOString(),kind:extracted?.kind??'other',summary:extracted?label+' — '+extracted.title:'تعذر استخراج الحجز؛ يحتاج مراجعة',status:extracted?'pending_link':'unparsed',sourceRef:'mail:'+id,suggestedMatch:null,extracted,tripSuggestion:null,reportedState:state};
}
function dedup(key,ownerId,tripId,envelope,candidate,deliveryKey,index){
 // Same reservation reference and exact extracted facts/state can match
 // across channels. With no reference or trusted issuer identity, only
 // suppress a replay of the same delivery; never guess booking equality.
 if(!candidate?.reference||!bounded(envelope.issuerKey,200)){
  return hash(key,'booking-delivery-item-v1',[deliveryKey,index]);
 }
 return bookingFactIdentity(key,{ownerId,tripId,issuerKey:envelope.issuerKey,reference:candidate.reference,extracted:candidate.extracted,reservationState:candidate.reservationState}).exact;
}
// Check prior scoped fingerprints without migrating or exposing references.
// A forwarding alias is not a new reservation identity. Do not overwrite
// the existing card, binding, or explicit unlink. Changed facts/state are
// separate review cards; absence of trusted issuer/reference is not equality.
function priorFactRows(existing,key,ownerId,trips,input,candidate,deliveryKey,index){
 if(trips===null||!candidate?.reference||!bounded(input.issuerKey,200))return [];
 const scopes=[null,...trips.map(t=>t.id)];
 return scopes.map(scope=>existing.get(ownerId,dedup(key,ownerId,scope,input,candidate,deliveryKey,index))).filter(row=>row!==undefined);
}
// Compare explicit fields, not serialization order or per-item sourceRef.
function evidenceFacts(evidence){
 return evidence.map(e=>[e.role,e.name,e.iataCode,e.address?.streetAddress??null,e.address?.postalCode??null,e.address?.city??null,e.address?.region??null,e.address?.country??null,e.point?.latitude??null,e.point?.longitude??null,e.source]).sort((a,b)=>a[0].localeCompare(b[0]));
}
function selectFingerprint(existing,key,ownerId,trips,input,candidate,deliveryKey,index,tripId,evidence){
 const scoped=dedup(key,ownerId,tripId,input,candidate,deliveryKey,index);
 const prior=priorFactRows(existing,key,ownerId,trips,input,candidate,deliveryKey,index);
 const direct=existing.get(ownerId,scoped);
 if(direct&&!prior.some(row=>row.id===direct.id))prior.push(direct);
 if(!evidence.length)return {fingerprint:scoped,duplicate:prior.length>0,unlinked:false};
 const facts=evidenceFacts(evidence);
 const variant=hash(key,'booking-place-facts-v1',[dedup(key,ownerId,null,input,candidate,deliveryKey,index),facts]);
 if(existing.get(ownerId,variant))return {fingerprint:variant,duplicate:true,unlinked:false};
 const same=prior.some(row=>JSON.stringify(evidenceFacts(row.place_body===null?[]:JSON.parse(row.place_body)))===JSON.stringify(facts));
 const unlinked=prior.some(row=>JSON.parse(row.body).association?.state==='unlinked_by_traveler');
 return {fingerprint:prior.length?variant:scoped,duplicate:same,unlinked};
}
function checkCapacity(db,ownerId,at){
 const recent=db.prepare('SELECT COUNT(*) AS n FROM owned_booking_mail_deliveries WHERE owner_id=? AND received_at>?').get(ownerId,at-DAY).n;
 if(recent>=100){throw fail('BOOKING_MAIL_RATE_LIMIT',429)}
 const total=db.prepare('SELECT COUNT(*) AS n FROM owned_booking_mail_deliveries WHERE owner_id=?').get(ownerId).n;
 if(total>=10000){throw fail('BOOKING_MAIL_LEDGER_CAPACITY',409)}
 const count=db.prepare('SELECT COUNT(*) AS n FROM owned_booking_inbox WHERE owner_id=?').get(ownerId).n;
 return count;
}
function permittedOriginalPlaces(ownerId,candidate,issuerKey,canRetainPlaceEvidence){
 if(typeof canRetainPlaceEvidence!=='function'||!candidate?.placeEvidence?.length)return [];
 // Rights are decided by a trusted adapter, never by a field in the email.
 return candidate.placeEvidence.filter(e=>canRetainPlaceEvidence({ownerId,issuerKey,role:e.role,source:e.source})===true);
}
function retainOriginalPlaces(db,ownerId,item,evidence){
 if(evidence.length)insertReceivedBookingPlaceEvidence(db,ownerId,item,evidence.map(e=>({...e,sourceRef:item.sourceRef,retention:'allowed'})));
}
// The trusted caller opts in; the envelope cannot turn this on. Read all
// owner trips in the same transaction as the inbox insert.
function ownerTrips(db,ownerId,enabled){
 if(enabled!==true)return null;
 return db.prepare('SELECT id,revision,body FROM owned_trips WHERE owner_id=? ORDER BY id').all(ownerId).map(row=>({...JSON.parse(row.body).trip,id:row.id,revision:row.revision}));
}
// Called only in the existing trip-write transaction. Recalculate only
// records already opted in; never revive a traveler-unlinked association.
export function refreshBookingAssociations(db,ownerId){
 const rows=db.prepare("SELECT id,trip_id,body FROM owned_booking_inbox WHERE owner_id=? AND json_extract(body,'$.status')='pending_link' AND json_extract(body,'$.association.state') IN ('auto_linked_needs_review','ambiguous_needs_review','unmatched') ORDER BY id").all(ownerId);
 if(!rows.length)return;
 const trips=ownerTrips(db,ownerId,true);
 const update=db.prepare('UPDATE owned_booking_inbox SET body=? WHERE owner_id=? AND id=? AND body=?');
 for(const row of rows){
  const item=JSON.parse(row.body),prior=item.association;
  const proposal=proposeBookingAssociation(item,{trips,boundTripId:row.trip_id});
  const unchanged={...proposal,associationRevision:prior.associationRevision};
  if(JSON.stringify(unchanged)===JSON.stringify(prior))continue;
  const association={...proposal,associationRevision:prior.associationRevision+1};
  if(update.run(JSON.stringify({...item,association}),ownerId,row.id,row.body).changes!==1)throw fail('BOOKING_ASSOCIATION_STALE',409);
 }
}
function associate(item,trips,tripId){
 if(trips===null||item.status!=='pending_link')return item;
 const association=proposeBookingAssociation(item,{trips,boundTripId:tripId});
 return {...item,association:{...association,associationRevision:1}};
}
function matchRegistered(db,ownerId,item,candidate,issuerKey,resolveBookingProvider){
 if(typeof resolveBookingProvider!=='function'||!bounded(issuerKey,200)||!candidate?.reference)return item;
 const provider=resolveBookingProvider({ownerId,issuerKey});
 const duplicateOf=findRegisteredBooking(db,ownerId,provider,candidate.reference);
 return duplicateOf?{...item,duplicateOf}:item;
}
export function ingestBookingMail(db,envelope,{domain,key,clock=Date.now,canRetainPlaceEvidence,prepareAssociations=false,resolveBookingProvider}={}){
 const input=validatedEnvelope(envelope),at=clock();
 if(!Buffer.isBuffer(key)||key.length!==32||!time(at)){throw fail('BOOKING_MAIL_CONFIG_INVALID',500)}
 // In this slice all deliveries use a currently valid forwarding alias.
 // OAuth requires a separate authenticated account binding, not a guessed
 // address. The channel is only a trusted synthetic transport label here.
 db.exec('BEGIN IMMEDIATE');
 try{
  const binding=resolveBookingMailRecipient(db,input.recipient,domain);
  if(!binding){throw fail('BOOKING_MAIL_RECIPIENT_UNKNOWN',404)}
  const {ownerId,tripId}=binding;
  const deliveryKey=hash(key,'booking-delivery-v1',[ownerId,input.channel,input.deliveryId]);
  if(db.prepare('SELECT 1 FROM owned_booking_mail_deliveries WHERE owner_id=? AND delivery_key=?').get(ownerId,deliveryKey)){
   db.exec('COMMIT');return {added:0,duplicate:true};
  }
  const count=checkCapacity(db,ownerId,at),trips=ownerTrips(db,ownerId,prepareAssociations);
  const extracted=extractStructuredBookingMail(input.html,{includePlaceEvidence:typeof canRetainPlaceEvidence==='function'});
  const candidates=extracted.length?extracted:[null];
  if(candidates.length>20){throw fail('BOOKING_MAIL_TOO_MANY_RESERVATIONS',400)}
  const existing=db.prepare('SELECT i.id,i.body,p.body AS place_body FROM owned_booking_inbox i LEFT JOIN owned_booking_place_evidence p ON p.owner_id=i.owner_id AND p.booking_item_id=i.id WHERE i.owner_id=? AND i.dedup_key=?');
  const insert=db.prepare('INSERT INTO owned_booking_inbox VALUES(?,?,?,?,?,?)');
  let added=0;
  for(const [index,candidate] of candidates.entries()){
   const scoped=dedup(key,ownerId,tripId,input,candidate,deliveryKey,index);
   if(trips===null&&existing.get(ownerId,scoped))continue;
   const evidence=permittedOriginalPlaces(ownerId,candidate,input.issuerKey,canRetainPlaceEvidence);
   const choice=selectFingerprint(existing,key,ownerId,trips,input,candidate,deliveryKey,index,tripId,evidence);
   if(choice.duplicate)continue;
   if(count+added>=500){throw fail('BOOKING_MAIL_INBOX_CAPACITY',409)}
   const id=randomUUID(),matched=matchRegistered(db,ownerId,preview(candidate,at,id),candidate,input.issuerKey,resolveBookingProvider);
   const item=associate(matched,trips,tripId);
   if(choice.unlinked&&!item.duplicateOf)item.association={state:'unlinked_by_traveler',candidates:[],issues:[],reviewRequired:true,associationRevision:1};
   insert.run(ownerId,id,choice.unlinked?null:tripId,at,choice.fingerprint,JSON.stringify(item));
   retainOriginalPlaces(db,ownerId,item,evidence);
   added++;
  }
  db.prepare('INSERT INTO owned_booking_mail_deliveries VALUES(?,?,?)').run(ownerId,deliveryKey,at);
  db.exec('COMMIT');return {added,duplicate:added===0};
 }catch(e){db.exec('ROLLBACK');throw e}
}

// Durable delivery claim before any external request; a failed or interrupted
// extraction leaves the original review card intact, without automatic retry.
function modelPlaceholder(db,input,binding,key){
 const deliveryKey=hash(key,'booking-delivery-v1',[binding.ownerId,input.channel,input.deliveryId]);
 const fingerprint=dedup(key,binding.ownerId,binding.tripId,input,null,deliveryKey,0);
 const row=db.prepare('SELECT id,body,received_at,trip_id FROM owned_booking_inbox WHERE owner_id=? AND dedup_key=?').get(binding.ownerId,fingerprint);
 return row&&row.trip_id===binding.tripId&&JSON.parse(row.body).status==='unparsed'?{...row,deliveryKey}:null;
}
function stillAuthorized(db,input,binding,domain,canProcess){
 const current=resolveBookingMailRecipient(db,input.recipient,domain);
 return current?.ownerId===binding.ownerId&&current.tripId===binding.tripId&&canProcess(binding.ownerId)===true;
}
function applyModelPreviews(db,input,binding,placeholder,candidates,{domain,key,canProcess}){
 db.exec('BEGIN IMMEDIATE');
 try{
  const current=modelPlaceholder(db,input,binding,key);
  if(!stillAuthorized(db,input,binding,domain,canProcess)||!current||current.id!==placeholder.id){
   db.exec('COMMIT');return 'discarded';
  }
  const count=db.prepare('SELECT COUNT(*) AS n FROM owned_booking_inbox WHERE owner_id=?').get(binding.ownerId).n;
  if(count+candidates.length-1>500){db.exec('COMMIT');return 'capacity'}
  const first=preview(candidates[0],current.received_at,current.id);
  db.prepare('UPDATE owned_booking_inbox SET body=? WHERE owner_id=? AND id=?').run(JSON.stringify(first),binding.ownerId,current.id);
  const insert=db.prepare('INSERT INTO owned_booking_inbox VALUES(?,?,?,?,?,?)');
  for(const [index,candidate] of candidates.slice(1).entries()){
   const id=randomUUID(),fingerprint=dedup(key,binding.ownerId,binding.tripId,input,candidate,current.deliveryKey,index+1);
   insert.run(binding.ownerId,id,binding.tripId,current.received_at,fingerprint,JSON.stringify(preview(candidate,current.received_at,id)));
  }
  db.exec('COMMIT');return 'extracted';
 }catch(e){db.exec('ROLLBACK');throw e}
}
export async function ingestBookingMailWithModel(db,envelope,{domain,key,clock=Date.now,canProcess=()=>false,env=process.env,fetcher=fetch}={}){
 const input={...validatedEnvelope(envelope)},at=clock();
 const result=ingestBookingMail(db,input,{domain,key,clock:()=>at});
 if(result.duplicate||env.RIHLA_BOOKING_MAIL_MODEL_ENABLED!=='true'){return {...result,model:'skipped'}}
 const binding=resolveBookingMailRecipient(db,input.recipient,domain);
 if(!binding||!stillAuthorized(db,input,binding,domain,canProcess)){return {...result,model:'skipped'}}
 const placeholder=modelPlaceholder(db,input,binding,key);
 if(!placeholder||typeof input.text!=='string'||!input.text.trim()){return {...result,model:'skipped'}}
 let candidates;
 try{candidates=await extractUnstructuredBookingMail(input.text,{consent:true,env,fetcher})}
 catch{return {...result,model:'unavailable'}}
 if(!candidates.length){return {...result,model:'no_match'}}
 const model=applyModelPreviews(db,input,binding,placeholder,candidates,{domain,key,canProcess});
 return {...result,added:model==='extracted'?candidates.length:result.added,model};
}
