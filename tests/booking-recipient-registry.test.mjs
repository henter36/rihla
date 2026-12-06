import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {refreshBookingRecipients} from '../server/booking-recipient-refresh.mjs';
import {openBookingRecipientRegistry} from '../server/booking-recipient-registry.mjs';
import {bookingRecipientFingerprint} from '../server/booking-recipient-binding.mjs';
import {inspectBookingContacts} from '../server/booking-contact-discovery.mjs';
import {setup} from './booking-request-fixture.mjs';
import {entry} from './booking-request-service-fixture.mjs';
const day=86400000,host='museum.example.invalid';
const binding={id:entry.id,serviceId:entry.serviceId,serviceType:'activity',serviceName:'Museum visit',currency:'EUR',placeId:'museum_place',activityTitles:['Museum'],venueName:'Museum'};
const identity={name:'Museum',city:'Girona',country:'ES'};
const hosts=new Set([host]);
function research(at,email='reservations@museum.example.invalid'){
 const venue={'@type':'Museum',name:identity.name,address:{addressLocality:identity.city,addressCountry:identity.country},contactPoint:{contactType:'reservations',email}};
 const page={url:'https://'+host+'/visit',retrievedAt:new Date(at).toISOString(),html:'<script type="application/ld+json">'+JSON.stringify(venue)+'</script>'};
 return {...inspectBookingContacts(page,{identity,officialHosts:hosts,now:at}),authorityChecks:[]};
}
function fixture(t){
 const f=setup(t),path=join(f.root,'recipients.sqlite');
 const open=()=>{const r=openBookingRecipientRegistry(path,{clock:f.clock});f.handles.push(r);return r};
 const registry=open();
 const record=(revision,result=research(f.clock()),r=registry)=>r.recordResearch({binding,research:result,officialHosts:hosts,expectedRevision:revision});
 const approve=(pending,r=registry)=>r.approve({id:binding.id,serviceId:binding.serviceId,expectedRevision:pending.revision,expectedProposalKey:pending.proposal.proposalKey,approved:true});
 const resolve=(r=registry)=>r.resolveRecipient(binding.id,binding.serviceId);
 return {...f,registry,open,record,approve,resolve};
}
test('persisted approved channel survives reopen and renews identical identity automatically',t=>{
 const f=fixture(t),p=f.record(0);
 assert.equal(p.status,'pending');assert.equal(f.resolve(),null);
 const a=f.approve(p),before=bookingRecipientFingerprint(f.resolve());
 f.advance(25*day);
 const second=f.open();assert.equal(f.resolve(second).email,a.entry.email);
 assert.equal(second.listRefreshCandidates().length,1);
 const renewed=f.record(a.revision,research(f.clock()),second);
 assert.equal(renewed.status,'active');assert.equal(renewed.reason,'channel_reverified');
 assert.equal(bookingRecipientFingerprint(f.resolve()),before);
 assert.equal(f.registry.listRefreshCandidates().length,0);
});
test('changed channel suspends old resolution until distinct approval and rejects stale write',t=>{
 const f=fixture(t),a=f.approve(f.record(0)),second=f.open();
 f.advance(day);
 const p=f.record(a.revision,research(f.clock(),'new@museum.example.invalid'),second);
 assert.equal(p.status,'pending');assert.equal(f.resolve(),null);
 assert.throws(()=>f.record(a.revision),{code:'BOOKING_DIRECTORY_STALE'});
 const accepted=f.approve(p);
 assert.equal(accepted.entry.email,'new@museum.example.invalid');
 assert.notEqual(bookingRecipientFingerprint(accepted.entry),bookingRecipientFingerprint(a.entry));
});
test('incomplete recheck preserves only unexpired authorization; conflicting channels suspend it',t=>{
 const f=fixture(t),a=f.approve(f.record(0));
 f.advance(day);
 const incomplete=f.record(a.revision,{candidates:[],authorityChecks:[]});
 assert.equal(incomplete.reason,'recheck_incomplete');assert.ok(f.resolve());
 f.advance(29*day);assert.equal(f.resolve(),null);
 const fresh=research(f.clock()),conflicting={...fresh,candidates:[...fresh.candidates,...research(f.clock(),'other@museum.example.invalid').candidates]};
 const review=f.record(incomplete.revision,conflicting);
 assert.equal(review.status,'review');assert.equal(review.reason,'conflicting_booking_channels');
 assert.equal(f.resolve(),null);
});
test('approval of stale or wrong proposal cannot activate a recipient',t=>{
 const f=fixture(t),p=f.record(0);
 const args={id:p.id,serviceId:p.serviceId,expectedRevision:p.revision,approved:true,expectedProposalKey:'wrong'};
 assert.throws(()=>f.registry.approve(args),{code:'BOOKING_DIRECTORY_APPROVAL_INVALID'});
 assert.equal(f.resolve(),null);
 f.advance(30*day);
 assert.throws(()=>f.approve(p),{code:'BOOKING_DIRECTORY_APPROVAL_INVALID'});
 assert.equal(f.resolve(),null);
});

test('incomplete evidence cannot preserve approval after canonical service or place changes',t=>{
 const f=fixture(t),a=f.approve(f.record(0));
 const result=f.registry.recordResearch({binding:{...binding,placeId:'different_museum'},research:{candidates:[],authorityChecks:[]},officialHosts:hosts,expectedRevision:a.revision});
 assert.equal(result.status,'review');assert.equal(f.resolve(),null);
});

const plan={binding,identity,officialHosts:hosts,rootUrls:['https://'+host+'/visit']};
function refresh(f,overrides={}){
 return refreshBookingRecipients({registry:f.registry,loadPlan:async()=>plan,researchOptions:{clock:f.clock,fetchPage:async url=>({url,retrievedAt:new Date(f.clock()).toISOString(),html:'<script type="application/ld+json">'+JSON.stringify({'@type':'Museum',name:identity.name,address:{addressLocality:identity.city,addressCountry:identity.country},contactPoint:{contactType:'reservations',email:'reservations@museum.example.invalid'}})+'</script>'})},...overrides});
}
test('worker renews due channel from direct official source, not a paid search',async t=>{
 const f=fixture(t);f.approve(f.record(0));f.advance(25*day);
 const result=await refresh(f);
 assert.equal(result.items[0].outcome,'channel_reverified');
 assert.equal(f.registry.listRefreshCandidates().length,0);
 assert.ok(f.resolve());
});
test('concurrent worker cannot duplicate research; failed lookup persists cooldown',async t=>{
 const f=fixture(t);f.approve(f.record(0));f.advance(25*day);
 let resume,started;
 const entered=new Promise(r=>{started=r}),pending=new Promise(r=>{resume=r});
 const first=refresh(f,{loadPlan:async()=>{started();await pending;return null}});
 await entered;
 assert.deepEqual((await refresh(f,{registry:f.open(),researcher:()=>assert.fail('duplicate research')})).items,[]);
 resume();assert.equal((await first).items[0].outcome,'plan_unavailable');
 assert.deepEqual((await refresh(f,{registry:f.open()})).items,[]);
 f.advance(6*3600000);
 assert.equal((await refresh(f)).items[0].outcome,'channel_reverified');
});
test('expired lease and changed revision reject late research results',async t=>{
 const f=fixture(t),a=f.approve(f.record(0));f.advance(25*day);
 const args={id:binding.id,serviceId:binding.serviceId,expectedRevision:a.revision,leaseMs:60000};
 const token=f.registry.claimRefresh(args);assert.ok(token);
 f.advance(60001);
 assert.throws(()=>f.registry.recordResearch({binding,research:research(f.clock()),officialHosts:hosts,expectedRevision:a.revision,refreshToken:token}),{code:'BOOKING_DIRECTORY_REFRESH_CLAIM_LOST'});
 assert.ok(f.resolve());
});
