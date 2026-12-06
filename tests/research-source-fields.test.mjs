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

test('public access and named entrance are separate observations, not opening hours',()=>{
 const c={...card,kind:'place'};
 const a=run('Mercat de les flors\nLloc: Rambla de la Llibertat\nAccés: accés públic\nEntrada: North gate\nDates de tancament: 2027-01-02',{c}).activities[0];
 assert.equal(a.fields.find(x=>x.field==='placeAccess').value,'public_access_reported');assert.equal(a.fields.find(x=>x.field==='reportedAccessPoint').value,'North gate');assert.deepEqual(a.excludedDates,['2027-01-02']);assert.ok(!a.fields.some(x=>x.field==='openingHours'));assert.equal(a.scheduleConfirmed,false);
});
test('mismatched branch, nonexact permission and historical closure do not create current access claims',()=>{
 const c={...card,kind:'place'};
 const wrong=run('Mercat de les flors\nLloc: Other\nAccess: public access\nEntrance: Gate',{c}).activities[0];assert.ok(!wrong.fields.some(x=>x.field==='placeAccess'||x.field==='reportedAccessPoint'));
 const uncertain=run('Mercat de les flors\nLloc: Rambla de la Llibertat\nAccess: public access except holidays',{c}).activities[0];assert.ok(!uncertain.fields.some(x=>x.field==='placeAccess'));
 const u='https://example.org/memoria_2024.pdf',historical=run('Mercat de les flors\nLloc: Rambla de la Llibertat\nClosure dates: 2027-01-02',{c:{...c,sources:[{url:u}]},u,format:'pdf'}).activities[0];assert.deepEqual(historical.excludedDates,[]);
});

test('date range tokenizer handles long whitespace and rejects malformed or reversed range',()=>{
 const c={...card,kind:'place'},prefix='Mercat de les flors\nLloc: Rambla de la Llibertat\nClosure dates: ';
 const valid=run(prefix+'2027-01-01'+' '.repeat(10000)+'— 2027-01-02',{c}).activities[0];
 assert.deepEqual(valid.excludedDates,['2027-01-01','2027-01-02']);
 for(const v of ['2027-01-03 - 2027-01-01','2027-01-01 - 2027-01-02 - 2027-01-03','2027-02-30','2027-01-01 and 2027-01-02']){
  assert.deepEqual(run(prefix+v,{c}).activities[0].excludedDates,[]);
 }
});
test('coordinates are bound to the named entrance of the exact venue, never guessed from a URL',()=>{
 const c={...card,kind:'place'},prefix='Mercat de les flors\nLloc: Rambla de la Llibertat\nAccess: public access\nEntrance: North gate\nEntrance coordinates: ';
 const a=run(prefix+'41.98, 2.82',{c}).activities[0];
 assert.deepEqual(a.fields.find(f=>f.field==='reportedAccessCoordinates').value,{name:'North gate',latitude:41.98,longitude:2.82});
 for(const v of ['91, 2.82','https://maps.example.org/41,2','41.98, 2.82, 5','NaN, 2']){
  assert.ok(!run(prefix+v,{c}).activities[0].fields.some(f=>f.field==='reportedAccessCoordinates'));
 }
 assert.ok(!run(prefix.replace('Entrance: North gate\n','')+'41.98, 2.82',{c}).activities[0].fields.some(f=>f.field==='reportedAccessCoordinates'));
});

test('a repeated access label preserves the negative observation and every explicit closure',()=>{
 const c={...card,kind:'place'};
 const a=run('Mercat de les flors\nLloc: Rambla de la Llibertat\nAccess: public access\nHours: 09:00–14:00\nAccess: permit required\nClosure dates: 2027-01-01\nClosure dates: 2027-01-02',{c}).activities[0];
 assert.deepEqual(a.fields.filter(f=>f.field==='placeAccess').map(f=>f.value),['public_access_reported','restricted_access_reported']);
 assert.ok(a.conflictingFields.includes('placeAccess'));assert.deepEqual(a.excludedDates,['2027-01-01','2027-01-02']);
});
test('an explicitly dated event closure is retained and conflicting entrance names cannot bind coordinates',()=>{
 const c={...card,kind:'event'},prefix='Mercat de les flors\nLloc: Rambla de la Llibertat\n';
 const e=run(prefix+'Closure dates: 2027-01-02',{c}).activities[0];assert.deepEqual(e.excludedDates,['2027-01-02']);
 const p=run(prefix+'Entrance: North gate\nEntrance: South gate\nEntrance coordinates: 41.98, 2.82',{c:{...c,kind:'place'}}).activities[0];
 assert.ok(!p.fields.some(f=>f.field==='reportedAccessCoordinates'));
});
