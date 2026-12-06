import test from 'node:test';
import assert from 'node:assert/strict';
import {researchBookingContacts} from '../server/booking-contact-research.mjs';
const now=Date.UTC(2027,0,1),directoryUrl='https://tourism.example.invalid/venue',root='https://operator.example.invalid/venue';
const identity={name:'Museum Venue',city:'Girona',country:'ES',street:'Carrer 1'};
const venue={'@type':'Museum',name:identity.name,address:{streetAddress:identity.street,addressLocality:identity.city,addressCountry:identity.country},url:root};
const page=(url,n)=>({url,retrievedAt:new Date(now).toISOString(),html:'<script type="application/ld+json">'+JSON.stringify(n)+'</script>'});
const officialHosts=new Set(),authorityHosts=new Set(['tourism.example.invalid']);
const options={identity,officialHosts,authorityHosts,clock:()=>now,fields:['email']};
function reader(calls){return async url=>{
 calls.push(url);
 if(url===directoryUrl){return page(url,venue)}
 if(url===root){return page(url,{...venue,email:'booking@operator.example.invalid'})}
 assert.fail('unexpected URL '+url);
}}
test('known independent directory expands research scope without changing configured hosts',async()=>{
 const calls=[];
 const r=await researchBookingContacts({...options,directoryUrls:[directoryUrl],fetchPage:reader(calls),allowSearch:true,discoverer:()=>assert.fail('not needed')});
 assert.equal(r.searchStatus,'not_needed');assert.equal(r.authorityChecks[0].status,'website_corroborated');
 assert.equal(r.candidates[0].value,'booking@operator.example.invalid');
 assert.equal(r.requiresReview,true);assert.equal(officialHosts.size,0);
 assert.deepEqual(calls,[directoryUrl,root,root]);
});
test('search citation from a configured authority can introduce corroborated operator',async()=>{
 const calls=[];
 const r=await researchBookingContacts({...options,fetchPage:reader(calls),allowSearch:true,discoverer:async()=>({status:'research_candidate',sources:[{url:root},{url:directoryUrl}]})});
 assert.deepEqual(r.missingFields,[]);assert.equal(r.authorityChecks.length,1);
 assert.equal(r.leads[0].authority,'unverified_source');
 assert.deepEqual(calls,[directoryUrl,root,root]);
});
test('untrusted citation or mismatched operator never extends scope or excludes activity',async()=>{
 const calls=[];
 const r=await researchBookingContacts({...options,allowSearch:true,discoverer:async()=>({status:'research_candidate',sources:[{url:'https://news.example.invalid/venue'},{url:directoryUrl}]}),fetchPage:async url=>{
  calls.push(url);return page(url,url===directoryUrl?venue:{...venue,name:'Other museum'});
 }});
 assert.deepEqual(calls,[directoryUrl,root]);assert.equal(r.authorityChecks[0].status,'operator_identity_review');
 assert.deepEqual(r.candidates,[]);assert.equal(r.excludeActivity,false);
});
