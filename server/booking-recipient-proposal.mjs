// Internal trusted-service workflow. Inputs must come from the canonical
// place/service record and the server's own research, never a traveler/model
// payload. A proposal is not an approved recipient or traveler authorization.
import {createHash} from 'node:crypto';
import {approvedURL} from './research-source-inspection.mjs';
import {validBookingRecipientEntry} from './booking-recipient-directory.mjs';
const DAY=86400000;
const iso=n=>new Date(n).toISOString();
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const validHash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const fieldSet=new Set(['contactPoint.email','mailto','labeled_text']);
function evidenceTime(source,now,maxAgeMs){
 const at=Date.parse(source?.retrievedAt);
 return Number.isFinite(at)&&iso(at)===source.retrievedAt&&at<=now&&now-at<maxAgeMs&&validHash(source.sha256);
}
function evidenceHost(source){
 try{const u=new URL(source?.url);return approvedURL(source.url,new Set([u.hostname]))===u.href?u.hostname:null}catch{return null}
}
function supportedAuthority(check,now,maxAgeMs){
 return check?.status==='website_corroborated'&&evidenceTime(check.directory,now,maxAgeMs)&&evidenceTime(check.operator,now,maxAgeMs)&&evidenceHost(check.operator)===check.host&&evidenceHost(check.directory)!==null&&evidenceHost(check.directory)!==check.host;
}
function bindingEntry(binding,contact,now,expiry){
 // Explicit allowlist, no private traveler fields or arbitrary properties.
 return {id:binding.id,serviceId:binding.serviceId,serviceType:binding.serviceType,serviceName:binding.serviceName,currency:binding.currency,placeId:binding.placeId,activityTitles:structuredClone(binding.activityTitles),...(binding.language===undefined?{}:{language:binding.language}),email:contact.value,sourceUrl:contact.source.url,verifiedAt:iso(now),expiresAt:iso(expiry),approved:false};
}
function matchContact(c,binding,hosts,now,maxAgeMs){
 return c?.kind==='email'&&c.status==='source_candidate'&&c.purpose==='reservation_explicit'&&fieldSet.has(c.field)&&typeof c.purposeEvidence==='string'&&c.purposeEvidence.length>0&&c.purposeEvidence.length<=100&&hosts.has(evidenceHost(c.source))&&evidenceTime(c.source,now,maxAgeMs)&&c.source.matchedVenue===binding.venueName;
}
function review(status,extra={}){return {status,...extra,excludeActivity:false,recipientAuthorized:false}}
export function proposeBookingRecipient({binding,research,officialHosts=new Set(),now=Date.now(),maxAgeMs=30*DAY}={}){
 if(!binding||typeof binding.venueName!=='string'||!binding.venueName||!(officialHosts instanceof Set)||!Number.isSafeInteger(now)||now<0||!Number.isSafeInteger(maxAgeMs)||maxAgeMs<DAY||maxAgeMs>90*DAY||now+maxAgeMs>8640000000000000){return review('binding_required')}
 if(!Array.isArray(research?.candidates)||!Array.isArray(research?.authorityChecks)){return review('research_required')}
 const checks=research.authorityChecks.filter(c=>supportedAuthority(c,now,maxAgeMs));
 const hosts=new Set([...officialHosts,...checks.map(c=>c.host)]);
 const eligible=research.candidates.filter(c=>matchContact(c,binding,hosts,now,maxAgeMs));
 const addresses=new Set(eligible.map(c=>c.value));
 if(addresses.size!==1){return review(addresses.size?'conflicting_booking_channels':'booking_channel_review_required')}
 const contact=eligible[0],host=evidenceHost(contact.source);
 const authority=checks.find(c=>c.host===host)??null;
 const sourceTimes=[Date.parse(contact.source.retrievedAt)];
 if(authority){sourceTimes.push(Date.parse(authority.directory.retrievedAt),Date.parse(authority.operator.retrievedAt))}
 const entry=bindingEntry(binding,contact,now,Math.min(...sourceTimes)+maxAgeMs);
 if(!validBookingRecipientEntry({...entry,approved:true})){return review('binding_required')}
 const evidence={contact:{field:contact.field,purposeEvidence:contact.purposeEvidence,source:structuredClone(contact.source)},authority:authority?{directory:structuredClone(authority.directory),operator:structuredClone(authority.operator)}:null,host};
 return review('eligible_for_approval',{entry,evidence,proposalKey:digest([entry,evidence])});
}
// Called only by a trusted administrative approval policy, never as an API
// that accepts a client-supplied proposal. Evidence changes invalidate approval.
export function approveBookingRecipientProposal(proposal,{expectedProposalKey,approved,now=Date.now()}={}){
 if(proposal?.status!=='eligible_for_approval'||approved!==true||expectedProposalKey!==proposal.proposalKey||proposal.proposalKey!==digest([proposal.entry,proposal.evidence])){return null}
 const entry={...structuredClone(proposal.entry),approved:true};
 if(!validBookingRecipientEntry(entry)||!Number.isSafeInteger(now)||Date.parse(entry.verifiedAt)>now||Date.parse(entry.expiresAt)<=now){return null}
 return {...entry,evidence:structuredClone(proposal.evidence)};
}
