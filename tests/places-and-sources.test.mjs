import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPlaces } from '../server/providers.mjs';
import { researchActivities } from '../server/research-plan.mjs';
import { openStore } from '../server/store.mjs';
test('Places adapter requires a key; returns candidate only',async()=>{
 await assert.rejects(searchPlaces({query:'Centre Civic Girona'},{env:{}}),{code:'NOT_CONFIGURED'});
 const r=await searchPlaces({query:'Centre Civic Girona'},{env:{GOOGLE_MAPS_API_KEY:'fake'},fetcher:async(url,o)=>{
  assert.equal(url,'https://places.googleapis.com/v1/places:searchText');
  assert.equal(JSON.parse(o.body).pageSize,5);assert.equal(o.headers['X-Goog-Api-Key'],'fake');
  assert.ok(o.headers['X-Goog-FieldMask'].includes('places.id'));
  return new Response(JSON.stringify({places:[{id:'example',displayName:{text:'Centre Civic'},formattedAddress:'Girona',googleMapsUri:'https://maps.google.com/example'}]}))
 }});
 assert.equal(r.status,'place_candidates');assert.equal(r.places[0].placeId,'example');assert.equal(r.places[0].address,'Girona');
});
test('previous cited sources are hints, not an allowlist for fresh search',async()=>{
 const store=openStore(':memory:');try{
  store.rememberSources('Girona',[{url:'https://example.org/agenda',title:'Prior'}],'2026-12-01');
  const input={destination:'Girona',startDate:'2027-01-01',endDate:'2027-01-02',preferences:'family'};
  let count=0;const text='Local Festival at Civic Centre 2027-01-01';
  const result=await researchActivities(input,{store,env:{OPENAI_API_KEY:'fake',OPENAI_MODEL:'test'},fetcher:async(_,o)=>{
   const body=JSON.parse(o.body);if(++count===1){
    assert.deepEqual(JSON.parse(body.input).sourceHints,['https://example.org/agenda']);
    assert.equal(body.tools[0].filters,undefined);
    return new Response(JSON.stringify({status:'completed',output:[{type:'web_search_call',status:'completed'},{type:'message',content:[{type:'output_text',text,annotations:[{type:'url_citation',url:'https://new.example.org/event',start_index:0,end_index:text.length}]}]}]}));
   }
   return new Response(JSON.stringify({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'{"activities":[]}'}]}]}));
  }});
  assert.equal(result.cards.length,0);assert.equal(store.listSources('Girona').length,2);
 }finally{store.close()}
});
