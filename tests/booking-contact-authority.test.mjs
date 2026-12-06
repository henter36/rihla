import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyBookingWebsite} from '../server/booking-contact-authority.mjs';
const now=Date.UTC(2027,0,1),directoryUrl='https://tourism.example.invalid/venues/dinner',rootUrl='https://venue.example.invalid/dinner';
const identity={name:'Dinner Venue',city:'Girona',country:'ES',street:'Carrer 1'};
const authorityHosts=new Set(['tourism.example.invalid']);
const venue={'@type':'Restaurant',name:identity.name,address:{streetAddress:identity.street,addressLocality:identity.city,addressCountry:identity.country},url:rootUrl};
const page=(url,n)=>({url,retrievedAt:new Date(now).toISOString(),html:'<script type="application/ld+json">'+JSON.stringify(n)+'</script>'});
const options={directoryUrl,identity,authorityHosts,clock:()=>now};
test('independent official listing and exact operator identity corroborate website only',async()=>{
 const calls=[];
 const result=await verifyBookingWebsite({...options,fetchPage:async(url,{hosts})=>{
  calls.push(url);assert.ok(hosts.has(new URL(url).hostname));return page(url,venue);
 }});
 assert.equal(result.status,'website_corroborated');assert.equal(result.rootUrl,rootUrl);
 assert.deepEqual(calls,[directoryUrl,rootUrl]);assert.equal(result.recipientAuthorized,false);
 assert.equal(result.directory.sha256.length,64);assert.equal(result.operator.sha256.length,64);
});
test('unknown authority, wrong locality or ambiguous directory do not fetch operator',async()=>{
 let calls=0;
 const fetchPage=async url=>{calls++;return page(url,[venue,{...venue,url:'https://other.example.invalid/dinner'}])};
 assert.equal((await verifyBookingWebsite({...options,directoryUrl:'https://news.example.invalid/story',fetchPage})).status,'authority_source_required');
 assert.equal(calls,0);
 assert.equal((await verifyBookingWebsite({...options,fetchPage})).status,'ambiguous_website');
 assert.equal(calls,1);
 const wrong=await verifyBookingWebsite({...options,fetchPage:async url=>page(url,{...venue,address:{...venue.address,addressLocality:'Barcelona'}})});
 assert.equal(wrong.status,'website_not_established');
});
test('operator mismatch, redirect and missing evidence never grant authority',async()=>{
 const wrong=await verifyBookingWebsite({...options,fetchPage:async url=>page(url,url===directoryUrl?venue:{...venue,name:'Other venue'})});
 assert.equal(wrong.status,'operator_identity_review');assert.equal(wrong.excludeActivity,false);
 const redirect=await verifyBookingWebsite({...options,fetchPage:async url=>page(url===rootUrl?'https://redirect.example.invalid':url,venue)});
 assert.equal(redirect.status,'operator_unavailable');
 assert.equal(redirect.recipientAuthorized,false);
});
