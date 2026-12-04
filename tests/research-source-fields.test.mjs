import test from 'node:test';
import assert from 'node:assert/strict';
import { attributeSourceFields } from '../server/research-source-fields.mjs';
const url='https://example.org/markets';
const input={startDate:'2027-01-01',endDate:'2027-01-03'};
const card={id:'activity-1',name:'Mercat de les Flors (سوق الزهور)',place:'Rambla de la Llibertat',sources:[{url}],calendar:{excludedDates:[]}};
function run(context,{c=card,u=url,format='html',excerpt='Mercat de les flors',matchedName='Mercat de les Flors',venueOnSameLine=false}={}){
 const saved={input,result:{cards:[c]}};
 const report={status:'direct_source_inspection',pages:[{url:u,format,status:'retrieved',activities:[{activityId:c.id,textEvidence:{matches:[{context,excerpt,matchedName,venueOnSameLine,page:format==='pdf'?1:null}]}}]}]};
 return attributeSourceFields(saved,report);
}
test('weekly rule and explicit labels become separate fields, not date confirmation',()=>{
 const r=run("Telèfon: previous\nMercat de les flors\nA long description of the local market and its seasonal flowers and plants in the town.\nLloc: Rambla de la Llibertat\nDates: Dissabtes\nHorari: 09:00–14:00\nPreu: Gratuït");
 const a=r.activities[0];assert.deepEqual(a.candidateDates,['2027-01-02']);assert.deepEqual(a.fields.map(f=>f.field),['venue','weeklyRecurrence','openingHours','reportedPrice']);assert.equal(a.scheduleConfirmed,false);assert.equal(r.providerRequests,0);
});
test('old dated agenda cannot be promoted to January recurring availability',()=>{
 const r=run('Mercat de les flors\nRambla de la Llibertat\nDe dissabte, 05 de desembre 2026 09:00 -');
 const a=r.activities[0];assert.deepEqual(a.outsideTripDates,['2026-12-05']);assert.deepEqual(a.candidateDates,[]);assert.equal(a.fields.find(f=>f.field==='eventStart').value,'09:00');
});
test('PDF row date bracket preserves all-day semantics without borrowing following hours',()=>{
 const c={...card,name:"Pessebre de l'Ajuntament (عرض)",place:'Plaça del Vi'};
 const row='Pessebre de l’Ajuntament Girona (Plaça del Vi) Tot el dia https://example.org/x';
 const r=run('11/12/2026-\n'+row+'\n7/1/2027\nDe dilluns a divendres: 10 – 20.30h',{c,format:'pdf',excerpt:row,matchedName:"Pessebre de l'Ajuntament",venueOnSameLine:true});
 assert.deepEqual(r.activities[0].candidateDates,['2027-01-01','2027-01-02','2027-01-03']);assert.deepEqual(r.activities[0].fields.map(x=>x.field),['dateRange','allDayDisplay','venue']);
});
test('historical report recurrence is retained without generating trip dates',()=>{
 const u='https://example.org/memoria_promocio_2024.pdf',c={...card,sources:[{url:u}]};
 const a=run('Mercat de les flors\nDates: dissabtes',{u,c,format:'pdf'}).activities[0];assert.equal(a.fields[0].sourcePeriodYear,2024);assert.deepEqual(a.candidateDates,[]);
});
test('Tuesday and Saturday rule excludes a previously reported closure',()=>{
 const c={...card,calendar:{excludedDates:['2027-01-02']}};
 const a=run('Mercat de les flors\nDates: Tots els dimarts i dissabtes',{c}).activities[0];assert.deepEqual(a.fields[0].value,[2,6]);assert.deepEqual(a.candidateDates,[]);
});
test('no cross-activity field leakage before heading or after new heading',()=>{
 const a=run('Horari: 08:00–09:00\nMercat de les flors\nDates: Dissabtes\nAnother market\nHorari: 18:00–20:00').activities[0];assert.deepEqual(a.fields.map(f=>f.field),['weeklyRecurrence']);
});
test('unknown source or mismatched identity cannot add fields',()=>{
 const r=run('Mercat de les flors\nDates: Dissabtes',{u:'https://other.example.org/a'});assert.equal(r.rejected[0].reason,'UNRELATED_SOURCE');assert.equal(r.summary.fieldObservations,0);
 assert.equal(run('Other\nDates: Dissabtes',{matchedName:'Other'}).summary.fieldObservations,0);
});
test('ambiguous rule, approximate hours and identity hold cannot create confirmed schedule',()=>{
 const c={...card,sourceReview:{identityReviewRequired:true}};
 const a=run('Mercat de les flors\nDates: Dissabtes excepte festius\nHorari: 09:00–14:00 aprox\nReserva: consultar',{c}).activities[0];assert.deepEqual(a.fields.map(x=>x.field),['bookingNote']);assert.deepEqual(a.candidateDates,[]);assert.equal(a.bookingConfirmed,false);
});

test('terminal punctuation does not discard historical weekday evidence',()=>{
 const u='https://example.org/memoria_promocio_2024.pdf',c={...card,sources:[{url:u}]};
 const a=run('Mercat de les flors\nDates: dissabtes.',{u,c,format:'pdf'}).activities[0];assert.equal(a.fields[0].sourcePeriodYear,2024);assert.deepEqual(a.fields[0].value,[6]);assert.deepEqual(a.candidateDates,[]);
});
