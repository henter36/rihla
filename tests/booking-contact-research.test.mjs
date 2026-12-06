import test from 'node:test';
import assert from 'node:assert/strict';
import {researchBookingContacts} from '../server/booking-contact-research.mjs';
const now=Date.UTC(2027,0,1),root='https://venue.example.invalid/',contact=root+'contact';
const identity={name:'Dinner Venue',city:'Girona',country:'ES',travelerEmail:'private@example.invalid'};
const officialHosts=new Set(['venue.example.invalid']);
const page=(url,html)=>({url,html,retrievedAt:new Date(now).toISOString()});
const direct=async url=>page(url,'<a href="mailto:reserve@venue.example.invalid">Email</a>');
const options={identity,officialHosts,rootUrls:[root],clock:()=>now,fetchPage:direct};
test('known field needs no model call',async()=>{
 const r=await researchBookingContacts({...options,fields:['email'],allowSearch:true,discoverer:()=>assert.fail('unnecessary search')});
 assert.equal(r.searchStatus,'not_needed');assert.deepEqual(r.missingFields,[]);
});
test('search missing fields only and inspect known citations directly',async()=>{
 const read=[];
 const r=await researchBookingContacts({...options,fields:['email','phone'],allowSearch:true,fetchPage:async url=>{
  read.push(url);return url===root?direct(url):page(url,'<a href="tel:+34972123456">Tel</a>');
 },discoverer:async(input,opts)=>{
  assert.deepEqual(input.fields,['phone']);assert.equal(input.venue.travelerEmail,undefined);assert.equal(opts.profile,'booking_contact');
  return {status:'research_candidate',sources:[{url:contact},{url:'https://news.example.invalid/article'}]};
 }});
 assert.deepEqual(read,[root,contact]);assert.deepEqual(r.missingFields,[]);
 assert.equal(r.leads[1].authority,'unverified_source');
});
test('failed search preserves direct evidence and activity',async()=>{
 const r=await researchBookingContacts({...options,allowSearch:true,discoverer:async()=>{throw new Error('offline')}});
 assert.equal(r.searchStatus,'provider_unavailable');assert.equal(r.candidates.length,1);assert.equal(r.excludeActivity,false);
});
test('new domain and model text cannot prove contact',async()=>{
 const r=await researchBookingContacts({...options,rootUrls:[],allowSearch:true,fetchPage:()=>assert.fail('unknown domain'),discoverer:async()=>({status:'research_candidate',text:'fake@example.invalid',sources:[{url:'https://new.example.invalid/contact'}]})});
 assert.deepEqual(r.candidates,[]);assert.equal(r.leads.length,1);assert.equal(r.excludeActivity,false);
});

test('general email does not satisfy a reservation-specific research request',async()=>{
 const r=await researchBookingContacts({...options,fields:['email'],requireReservationEmail:true,allowSearch:true,discoverer:async input=>{
  assert.deepEqual(input.fields,['email']);
  return {status:'research_candidate',sources:[]};
 }});
 assert.deepEqual(r.missingFields,['email']);
 assert.equal(r.searchStatus,'completed');assert.equal(r.candidates.length,1);
 assert.equal(r.excludeActivity,false);
});
