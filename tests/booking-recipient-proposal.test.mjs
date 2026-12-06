import test from 'node:test';
import assert from 'node:assert/strict';
import {proposeBookingRecipient,approveBookingRecipientProposal} from '../server/booking-recipient-proposal.mjs';
import {createBookingRecipientDirectory} from '../server/booking-recipient-directory.mjs';
import {entry} from './booking-request-service-fixture.mjs';
import {start} from './booking-request-fixture.mjs';
const DAY=86400000,host='venue.example.invalid';
const {email,sourceUrl,verifiedAt,approved,...service}=entry;
const binding={...service,venueName:'Venue'};
const source={url:'https://'+host+'/reservations',retrievedAt:new Date(start).toISOString(),sha256:'a'.repeat(64),matchedVenue:'Venue'};
const candidate={kind:'email',value:email,field:'contactPoint.email',purpose:'reservation_explicit',purposeEvidence:'reservations',source,status:'source_candidate'};
const research={candidates:[candidate],authorityChecks:[]};
const options={binding,research,officialHosts:new Set([host]),now:start};
const approve=p=>approveBookingRecipientProposal(p,{approved:true,expectedProposalKey:p.proposalKey,now:start});
test('qualified published channel requires distinct trusted approval and expires from directory',()=>{
 const p=proposeBookingRecipient(options);
 assert.equal(p.status,'eligible_for_approval');assert.equal(p.entry.approved,false);assert.equal(p.recipientAuthorized,false);
 assert.throws(()=>createBookingRecipientDirectory({entries:[p.entry],clock:()=>start}),{code:'BOOKING_DIRECTORY_INVALID'});
 const accepted=approve(p);assert.equal(accepted.approved,true);assert.equal(accepted.email,email);
 let now=start;const d=createBookingRecipientDirectory({entries:[accepted],clock:()=>now});
 assert.equal(d.resolveRecipient(entry.id,entry.serviceId).email,email);
 now+=30*DAY;assert.equal(d.resolveRecipient(entry.id,entry.serviceId),null);
});
test('general mailbox, weak identity, expired evidence and conflicting channels remain reviewable',()=>{
 const assess=candidates=>proposeBookingRecipient({...options,research:{...research,candidates}});
 for(const c of [{...candidate,purpose:undefined},{...candidate,source:{...source,matchedVenue:undefined}},{...candidate,source:{...source,retrievedAt:new Date(start-31*DAY).toISOString()}}]){
  assert.equal(assess([c]).status,'booking_channel_review_required');
  assert.equal(assess([c]).excludeActivity,false);
 }
 assert.equal(assess([candidate,{...candidate,value:'other@venue.example.invalid'}]).status,'conflicting_booking_channels');
 assert.equal(proposeBookingRecipient({...options,officialHosts:new Set()}).status,'booking_channel_review_required');
});
test('independent corroboration supports new host, without changing original host set',()=>{
 const officialHosts=new Set();
 const check={status:'website_corroborated',host,directory:{...source,url:'https://tourism.example.invalid/venue'},operator:{...source,url:'https://'+host+'/'}};
 const p=proposeBookingRecipient({...options,officialHosts,research:{...research,authorityChecks:[check]}});
 assert.equal(p.status,'eligible_for_approval');assert.ok(p.evidence.authority);assert.equal(officialHosts.size,0);
 assert.equal(proposeBookingRecipient({...options,officialHosts,research:{...research,authorityChecks:[{...check,directory:check.operator}]}}).status,'booking_channel_review_required');
});
test('proposal mutation, missing authorization and stale approval do not activate entry',()=>{
 const p=proposeBookingRecipient(options);
 assert.equal(approve({...p,entry:{...p.entry,email:'changed@example.invalid'}}),null);
 assert.equal(approveBookingRecipientProposal(p,{approved:false,expectedProposalKey:p.proposalKey,now:start}),null);
 assert.equal(approveBookingRecipientProposal(p,{approved:true,expectedProposalKey:p.proposalKey,now:start+30*DAY}),null);
});
