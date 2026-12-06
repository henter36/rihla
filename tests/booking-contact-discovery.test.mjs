import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectBookingContacts} from '../server/booking-contact-discovery.mjs';
const now=Date.UTC(2027,0,1);
const identity={name:'Venue Dinner',city:'Girona',country:'ES',street:'Carrer 1'},officialHosts=new Set(['venue.example.invalid']);
const venue={'@type':'Restaurant',name:identity.name,address:{streetAddress:identity.street,addressLocality:identity.city,addressCountry:'ES'},email:'reserve@venue.example.invalid',telephone:'+34 972 123 456',potentialAction:{'@type':'ReserveAction',target:'https://venue.example.invalid/reserve'}};
const page=n=>({url:'https://venue.example.invalid/contact',retrievedAt:new Date(now).toISOString(),html:'<script type="application/ld+json">'+JSON.stringify(n)+'</script>'});
const inspect=(p,overrides={})=>inspectBookingContacts(p,{identity,officialHosts,now,...overrides});
test('direct structured venue match yields source-backed candidates only',()=>{
 const r=inspect(page(venue));assert.equal(r.status,'contact_candidates');assert.equal(r.candidates.length,3);
 assert.equal(r.requiresReview,true);assert.equal(r.excludeActivity,false);
 assert.ok(r.candidates.every(c=>c.status==='source_candidate'&&c.source.sha256.length===64));
});
test('unrelated venue, news domain and missing identity never grant a recipient',()=>{
 assert.equal(inspect(page({...venue,address:{...venue.address,addressLocality:'Barcelona'}})).status,'no_exact_venue_match');
 assert.equal(inspect({...page(venue),url:'https://news.example.invalid/story'}).status,'direct_source_required');
 assert.equal(inspect(page(venue),{identity:{name:venue.name}}).status,'identity_required');
});
test('ignore footer, invalid links, other provider domain and missing contact without excluding activity',()=>{
 const p=page({...venue,email:'invalid',telephone:'unknown',potentialAction:{'@type':'ReserveAction',target:'https://other.example.invalid/reserve'}});
 p.html+='<footer>email@example.invalid</footer>';
 const r=inspect(p);assert.equal(r.status,'contact_not_published');assert.deepEqual(r.candidates,[]);assert.equal(r.excludeActivity,false);
});
test('deduplicate matching graph evidence and reject future retrieval',()=>{
 const p=page({'@graph':[venue,venue]});
 assert.equal(inspect(p).candidates.length,3);
 assert.equal(inspect({...p,retrievedAt:new Date(now+1).toISOString()}).status,'direct_source_required');
});

test('explicit reservation ContactPoint wins over general mailbox without granting authority',()=>{
 const r=inspect(page({...venue,contactPoint:[{'@type':'ContactPoint',contactType:'reservations',email:venue.email,telephone:venue.telephone},{contactType:'customer service',email:'general@example.invalid'}]}));
 const email=r.candidates.find(c=>c.kind==='email');
 assert.equal(email.purpose,'reservation_explicit');assert.equal(email.purposeEvidence,'reservations');assert.equal(email.field,'contactPoint.email');
 assert.equal(r.requiresReview,true);assert.equal(r.candidates.some(c=>c.value==='general@example.invalid'),false);
 assert.equal(inspect(page(venue)).candidates.find(c=>c.kind==='email').purpose,undefined);
});
