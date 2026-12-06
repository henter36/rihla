// Durable public operator directory. This database is separate from traveler
// data and is written only by trusted server research/approval workflows.
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {proposeBookingRecipient,approveBookingRecipientProposal} from './booking-recipient-proposal.mjs';
import {createBookingRecipientDirectory} from './booking-recipient-directory.mjs';
import {bookingRecipientFingerprint} from './booking-recipient-binding.mjs';
const fail=code=>Object.assign(new Error(code),{code});
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(x);
const maxBytes=64000;
const DAY=86400000;
const validDuration=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
function sameChannel(a,b){
 return bookingRecipientFingerprint(a)===bookingRecipientFingerprint(b)&&JSON.stringify(a.activityTitles)===JSON.stringify(b.activityTitles)&&a.evidence?.host===b.evidence?.host;
}
function sameBinding(entry,binding){
 return ['id','serviceId','serviceType','placeId','serviceName','currency','language'].every(k=>(entry[k]??null)===(binding[k]??null))&&JSON.stringify(entry.activityTitles)===JSON.stringify(binding.activityTitles);
}
function transition(previous,proposal,now,binding){
 if(proposal.status==='eligible_for_approval'){
  const entry=approveBookingRecipientProposal(proposal,{expectedProposalKey:proposal.proposalKey,approved:true,now});
  if(!entry){throw fail('BOOKING_DIRECTORY_PROPOSAL_INVALID')}
  if(previous?.status==='active'&&sameChannel(previous.entry,entry)){
   if(Date.parse(entry.expiresAt)<Date.parse(previous.entry.expiresAt)){return {...previous,reason:'older_evidence_ignored'}}
   return {status:'active',reason:'channel_reverified',entry,proposal:null};
  }
  return {status:'pending',reason:previous?.entry?'channel_changed':'initial_approval',entry:previous?.entry??null,proposal};
 }
 if(previous?.status==='active'&&proposal.status==='booking_channel_review_required'&&sameBinding(previous.entry,binding)){
  return {...previous,reason:'recheck_incomplete'};
 }
 return {status:'review',reason:proposal.status,entry:previous?.entry??null,proposal:null};
}
function stored(row){
 if(!row){return null}
 const value=JSON.parse(row.body);
 return {...value,id:row.recipient_id,serviceId:row.service_id,revision:row.revision,updatedAt:row.updated_at};
}
function active(row,now){
 const r=stored(row);
 return r?.status==='active'&&Date.parse(r.entry.expiresAt)>now?r.entry:null;
}
export function openBookingRecipientRegistry(path,{clock=Date.now}={}){
 const db=new DatabaseSync(path);
 try{
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
   CREATE TABLE IF NOT EXISTS booking_recipients(recipient_id TEXT NOT NULL,service_id TEXT NOT NULL,revision INTEGER NOT NULL,updated_at INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(recipient_id,service_id));
   CREATE TABLE IF NOT EXISTS booking_recipient_events(recipient_id TEXT NOT NULL,service_id TEXT NOT NULL,revision INTEGER NOT NULL,at INTEGER NOT NULL,status TEXT NOT NULL,reason TEXT NOT NULL,PRIMARY KEY(recipient_id,service_id,revision));
   CREATE TABLE IF NOT EXISTS booking_recipient_refresh(recipient_id TEXT NOT NULL,service_id TEXT NOT NULL,token TEXT NOT NULL,lease_until INTEGER NOT NULL,next_at INTEGER NOT NULL,PRIMARY KEY(recipient_id,service_id));`);
  const get=db.prepare('SELECT * FROM booking_recipients WHERE recipient_id=? AND service_id=?');
  const all=db.prepare('SELECT * FROM booking_recipients ORDER BY recipient_id,service_id');
  const insert=db.prepare('INSERT INTO booking_recipients VALUES(?,?,?,?,?)');
  const update=db.prepare('UPDATE booking_recipients SET revision=?,updated_at=?,body=? WHERE recipient_id=? AND service_id=? AND revision=?');
  const refresh=db.prepare('SELECT * FROM booking_recipient_refresh WHERE recipient_id=? AND service_id=?');
  const claim=db.prepare('INSERT INTO booking_recipient_refresh VALUES(?,?,?,?,?) ON CONFLICT(recipient_id,service_id) DO UPDATE SET token=excluded.token,lease_until=excluded.lease_until,next_at=excluded.next_at');
  const release=db.prepare('UPDATE booking_recipient_refresh SET lease_until=0,next_at=? WHERE recipient_id=? AND service_id=? AND token=?');
  const event=db.prepare('INSERT INTO booking_recipient_events VALUES(?,?,?,?,?,?)');
  function scoped(recipientId,serviceId){
   if(!id(recipientId)||!id(serviceId)){throw fail('BOOKING_DIRECTORY_ID_INVALID')}
   return stored(get.get(recipientId,serviceId));
  }
  function write(recipientId,serviceId,expectedRevision,change,refreshToken){
   db.exec('BEGIN IMMEDIATE');
   try{
    const previous=scoped(recipientId,serviceId),revision=previous?.revision??0,now=clock();
    if(!Number.isSafeInteger(now)||now<0||now<(previous?.updatedAt??0)){throw fail('BOOKING_DIRECTORY_CLOCK_INVALID')}
    if(expectedRevision!==revision){throw fail('BOOKING_DIRECTORY_STALE')}
    if(refreshToken!==undefined){
     const lock=refresh.get(recipientId,serviceId);
     if(!lock||lock.token!==refreshToken||lock.lease_until<=now){throw fail('BOOKING_DIRECTORY_REFRESH_CLAIM_LOST')}
    }
    const next=change(previous,now);
    const body={status:next.status,reason:next.reason,entry:next.entry,proposal:next.proposal};
    const encoded=JSON.stringify(body);
    if(Buffer.byteLength(encoded)>maxBytes){throw fail('BOOKING_DIRECTORY_RECORD_TOO_LARGE')}
    const count=previous?update.run(revision+1,now,encoded,recipientId,serviceId,revision).changes:insert.run(recipientId,serviceId,1,now,encoded).changes;
    if(count!==1){throw fail('BOOKING_DIRECTORY_STALE')}
    event.run(recipientId,serviceId,revision+1,now,body.status,body.reason);
    db.exec('COMMIT');
    return {...body,id:recipientId,serviceId,revision:revision+1,updatedAt:now};
   }catch(e){db.exec('ROLLBACK');throw e}
  }
  return Object.freeze({
   get:scoped,
   recordResearch({binding,research,officialHosts,expectedRevision,maxAgeMs,refreshToken}){
    return write(binding?.id,binding?.serviceId,expectedRevision,(previous,now)=>{
     const proposal=proposeBookingRecipient({binding,research,officialHosts,now,maxAgeMs});
     return transition(previous,proposal,now,binding);
    },refreshToken);
   },
   approve({id:recipientId,serviceId,expectedRevision,expectedProposalKey,approved}){
    return write(recipientId,serviceId,expectedRevision,(previous,now)=>{
     if(previous?.status!=='pending'){throw fail('BOOKING_DIRECTORY_APPROVAL_CONFLICT')}
     const entry=approveBookingRecipientProposal(previous.proposal,{expectedProposalKey,approved,now});
     if(!entry){throw fail('BOOKING_DIRECTORY_APPROVAL_INVALID')}
     return {status:'active',reason:'explicit_approval',entry,proposal:null};
    });
   },
   resolveRecipient(recipientId,serviceId){
    if(!id(recipientId)||!id(serviceId)){return null}
    return active(get.get(recipientId,serviceId),clock());
   },
   match(trip,confirmedPlaces,activityId){
    const now=clock(),entries=all.all().map(row=>active(row,now)).filter(Boolean);
    return createBookingRecipientDirectory({entries,clock:()=>now}).match(trip,confirmedPlaces,activityId);
   },
   claimRefresh({id:recipientId,serviceId,expectedRevision,withinMs=7*DAY,leaseMs=10*60000,cooldownMs=6*3600000}){
    if(!validDuration(withinMs,0,90*DAY)||!validDuration(leaseMs,60000,3600000)||!validDuration(cooldownMs,60000,7*DAY)){throw fail('BOOKING_DIRECTORY_REFRESH_INVALID')}
    db.exec('BEGIN IMMEDIATE');
    try{
     const current=scoped(recipientId,serviceId),now=clock(),lock=refresh.get(recipientId,serviceId);
     if(!Number.isSafeInteger(now)||now<0){throw fail('BOOKING_DIRECTORY_CLOCK_INVALID')}
     let token=null;
     if(current?.revision===expectedRevision&&current.status==='active'&&Date.parse(current.entry.expiresAt)<=now+withinMs&&(!lock||Math.max(lock.lease_until,lock.next_at)<=now)){
      token=randomUUID();
      claim.run(recipientId,serviceId,token,now+leaseMs,now+Math.max(leaseMs,cooldownMs));
     }
     db.exec('COMMIT');return token;
    }catch(e){db.exec('ROLLBACK');throw e}
   },
   finishRefresh({id:recipientId,serviceId,token,cooldownMs=6*3600000}){
    if(!id(recipientId)||!id(serviceId)||!id(token)||!validDuration(cooldownMs,60000,7*DAY)){throw fail('BOOKING_DIRECTORY_REFRESH_INVALID')}
    return release.run(clock()+cooldownMs,recipientId,serviceId,token).changes===1;
   },
   listRefreshCandidates({withinMs=7*DAY,limit=100}={}){
    if(!Number.isSafeInteger(withinMs)||withinMs<0||!Number.isSafeInteger(limit)||limit<1||limit>1000){throw fail('BOOKING_DIRECTORY_REFRESH_INVALID')}
    const now=clock();
    return all.all().map(stored).filter(r=>r.status==='active'&&Date.parse(r.entry.expiresAt)<=now+withinMs).filter(r=>{
     const lock=refresh.get(r.id,r.serviceId);
     return !lock||Math.max(lock.lease_until,lock.next_at)<=now;
    }).sort((a,b)=>Date.parse(a.entry.expiresAt)-Date.parse(b.entry.expiresAt)).slice(0,limit).map(r=>({id:r.id,serviceId:r.serviceId,revision:r.revision,expiresAt:r.entry.expiresAt}));
   },
   close(){db.close()}
  });
 }catch(e){db.close();throw e}
}
