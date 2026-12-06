import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectOfficialContactPage,discoverOfficialBookingContacts} from '../server/booking-contact-pages.mjs';
const now=Date.UTC(2027,0,1),host='venue.example.invalid',root='https://'+host+'/',contact=root+'contact';
const identity={name:'Dinner Venue',city:'Girona',country:'ES'},officialHosts=new Set([host]);
const page=(html,url=root)=>({html,url,retrievedAt:new Date(now).toISOString()});
const inspect=html=>inspectOfficialContactPage(page(html),{identity,officialHosts,now});
test('HTML links and labeled text are candidates even without JSON-LD',()=>{
 const r=inspect('<h1>Dinner Venue</h1><p>Girona</p><a href="mailto:reserve@venue.example.invalid?subject=Hello">Email</a><a href="tel:+34972123456">Tel</a><a href="/reserve">Reservar</a><p>Email: bookings@venue.example.invalid</p><a href="/contact">Contacto</a>');
 assert.equal(r.candidates.length,4);assert.deepEqual(r.contactPages,[contact]);
 assert.ok(r.candidates.every(c=>c.status==='source_candidate'&&c.source.identityMatch==='name_city_observed'));
 assert.equal(r.requiresReview,true);assert.equal(r.excludeActivity,false);
});
test('missing page identity retains weaker official-host candidates for review',()=>{
 const r=inspect('<a href="mailto:info@venue.example.invalid">Email</a>');
 assert.equal(r.candidates[0].source.identityMatch,'official_host_only');
 assert.equal(r.requiresReview,true);
});
test('does not follow unrelated domains, scripts, arbitrary links or malformed values',()=>{
 const r=inspect('<script>var html=\'<a href="mailto:bad@example.invalid">Email</a>\'</script><!-- <a href="mailto:hidden@example.invalid">Hidden</a> --><a href="https://other.example.invalid/reserve">Book</a><a href="/news">News</a><a href="mailto:a@example.invalid%0Ab@example.invalid">Email</a><p>123456789</p>');
 assert.equal(r.status,'contact_not_published');assert.deepEqual(r.candidates,[]);assert.equal(r.excludeActivity,false);
});
test('bounded discovery follows official contact links and distinguishes retrieval failure',async()=>{
 const urls=[];
 const result=await discoverOfficialBookingContacts({rootUrl:root,identity,officialHosts,clock:()=>now,fetchPage:async url=>{
  urls.push(url);
  if(url===root){return page('<a href="/contact">Contact</a><a href="/missing">Contact</a><a href="https://other.example.invalid/contact">Contact</a>')}
  if(url===contact){return page('<a href="mailto:reserve@venue.example.invalid">Email</a>',contact)}
  throw Error('offline');
 }});
 assert.deepEqual(urls,[root,contact,root+'missing']);assert.equal(result.candidates.length,1);
 assert.equal(result.pages[2].status,'source_unavailable');
 const failed=await discoverOfficialBookingContacts({rootUrl:root,identity,officialHosts,fetchPage:async()=>{throw Error('offline')}});
 assert.equal(failed.status,'source_review_incomplete');assert.equal(failed.excludeActivity,false);
});

test('published positive booking labels bind purpose to the exact channel only',()=>{
 const r=inspect('<p>Reservations are not available</p><a href="mailto:reserve@venue.example.invalid">Email</a><a href="mailto:wrong@venue.example.invalid">No reservations</a><a href="mailto:reserve@venue.example.invalid">Reservations</a><p>Teléfono de reservas: +34 972 123 456</p>');
 const explicit=r.candidates.filter(c=>c.purpose==='reservation_explicit');
 assert.equal(explicit.length,2);assert.equal(explicit.find(c=>c.kind==='email').value,'reserve@venue.example.invalid');
 assert.equal(r.candidates.find(c=>c.value==='wrong@venue.example.invalid').purpose,undefined);
 assert.equal(r.requiresReview,true);
});
test('later explicit channel evidence is not discarded by earlier generic contact',async()=>{
 const r=await discoverOfficialBookingContacts({rootUrl:root,identity,officialHosts,clock:()=>now,fetchPage:async url=>url===root?page('<a href="mailto:reserve@venue.example.invalid">Email</a><a href="/contact">Contact</a>'):page('<a href="mailto:reserve@venue.example.invalid">Reservations</a>',contact)});
 assert.equal(r.candidates.length,1);assert.equal(r.candidates[0].purpose,'reservation_explicit');assert.equal(r.candidates[0].source.url,contact);
});
