import test from 'node:test';
import assert from 'node:assert/strict';
import {extractLocal} from '../server/research-local.mjs';
import {evidenceSegments,normalizeActivities,buildPreview,researchActivities} from '../server/research-plan.mjs';
const input={destination:'Girona',startDate:'2027-01-01',endDate:'2027-01-03',preferences:'family'};
const p={basePlace:'Hotel',zone:'Europe/Madrid',mode:'walk',start:540,end:1200};
const text=[
 '1) Mercat de Nadal (Market) — Plaça de la Independència — 2026-11-27 إلى 2027-01-05 ؛ Horari 10:30–21:00 (مغلق 25،26/12 و01/01). SRC1\n\nوصف/ملاءمة: سوق موسمي. المدة المقترحة: زيارة 45–120 دقيقة.',
 '2) IMAGINA / Fira de Girona — Fira de Girona — إصدارات موسم الشتاء حتى 2027-01-06 (مواسم سابقة). SRC2\n\nوصف/ملاءمة: معرض محتمل. المدة: 60–120 دقيقة.',
 "3) Pessebre de l'Ajuntament — Plaça del Vi — 2026-12-11 إلى 2027-01-07 ؛ عرض طوال اليوم أو بأوقات المعرض (10:00–20:30 أيام الأسبوع، عطلات نهاية الأسبوع 17:00–20:30). SRC3",
 '4) Mercat de les Flors (سوق الزهور) — Rambla de la Llibertat — يقام كل أيام السبت (tots els dissabtes)؛ توقيت البيع للجمهور 09:00–14:00. بالتالي 2027-01-02 متوقع. SRC4\n\nوصف/ملاءمة: سوق زهور. المدة المقترحة: 30–60 دقيقة.',
 "5) Mercat d'Intercanvi de la Lleona — Plaça de Sant Feliu / carrer Jaume Pons i Martí — يُنظّم أيّام السبت (ساعات تقريبية 09:00–14:00). SRC5\n\nالمدة: 30–90 دقيقة.",
 '6) Mercat de les Ribes del Ter — Parc de la Devesa — يُقام يومي الثلاثاء وسبت صباحاً (Tots els dimarts i dissabtes)؛ لذا يوم 2027-01-02 متوقع. SRC6\n\nالمدة: 45–120 دقيقة.'
].join('\n\n');
const annotations=[...text.matchAll(/SRC\d/g)].map(m=>({url:'https://example.org/'+m[0],start_index:Array.from(text.slice(0,m.index)).length,end_index:Array.from(text.slice(0,m.index+m[0].length)).length}));
const report={status:'research_candidate',text,sources:annotations.map(a=>({url:a.url})),citationParts:[{text,annotations}],checkedAt:'2026-12-04T00:00:00Z'};
const segments=evidenceSegments(report);
const raw=extractLocal(segments);
const result=()=>normalizeActivities(raw,segments,input);
test('numbered headings yield six identities with original literal evidence, no model copying',()=>{assert.equal(raw.activities.length,6);assert.equal(result().cards.length,6);assert.equal(result().rejected,0)});
test('duration lower bound is explicitly a proposed visit, not opening interval',()=>{const c=result().cards[3];assert.equal(c.calendar.visitMinutes,30);assert.equal(c.calendar.openingEnd,'14:00');assert.equal(c.calendar.visitDurationBasis,'model_visit_estimate')});
test('season without start, closure shorthand, conflicting and approximate hours remain blocked',()=>{const c=result().cards;assert.equal(c[0].calendar.exceptionCheckPending,true);assert.equal(c[1].calendar.dateFrom,null);assert.equal(c[1].calendar.visitMinutes,60);assert.equal(c[2].calendar.openingStart,null);assert.equal(c[4].calendar.openingStart,null);assert.equal(c[5].calendar.openingStart,null)});
test('weekly rules give Saturday candidate and only supported visit enters tentative preview',()=>{const c=result().cards;assert.deepEqual(c[3].calendar.eligibleDates,['2027-01-02']);const preview=buildPreview(c,input,p);assert.equal(preview.canApprove,false);assert.equal(preview.coverage.scheduledActivities,1);assert.equal(preview.trip.days[1].activities[0].title,c[3].name);assert.equal(preview.coverage.emptyDays.length,2)});
test('offline saved report requires zero provider calls',async()=>{const r=await researchActivities({...input,planning:p},{reuseReport:report,localOnly:true,env:{},fetcher:async()=>{throw Error('paid provider forbidden')}});assert.equal(r.cards.length,6);assert.equal(r.extractionMode,'local');assert.equal(r.usage.extraction,null)});
test('fully structured report skips second paid extraction in ordinary mode',async()=>{const r=await researchActivities(input,{reuseReport:report,env:{},fetcher:async()=>{throw Error('unexpected provider call')}});assert.equal(r.extractionMode,'local');assert.equal(r.cards.length,6)});
test('offline mode fails before provider call if checkpoint absent',async()=>{await assert.rejects(researchActivities(input,{localOnly:true,env:{},fetcher:async()=>{throw Error('paid provider forbidden')}}),{code:'OFFLINE_REQUIRES_CHECKPOINT'})});

function localPlace(text){
 const url='https://example.org/place',report={citationParts:[{text,annotations:[{url,start_index:0,end_index:Array.from(text).length}]}]};
 const segments=evidenceSegments(report);return normalizeActivities(extractLocal(segments),segments,input).cards[0];
}
test('explicit permanent place without hours remains an unknown candidate, not a fixed event',()=>{
 const c=localPlace('1) Forest park — North valley — PLACE: UNKNOWN\nالمدة: 45 دقيقة');
 assert.equal(c.kind,'place');assert.equal(c.calendar.type,'unknown');assert.equal(c.calendar.openingStart,null);assert.equal(buildPreview([c],input,p).coverage.scheduledActivities,0);
});
test('permanent place with explicit daily opening keeps ordinary flexible schedule',()=>{
 const c=localPlace('1) Forest park — North valley — PLACE: daily 09:00–14:00\nالمدة: 45 دقيقة');
 assert.equal(c.kind,'place');assert.equal(c.calendar.type,'daily');assert.equal(c.calendar.openingStart,'09:00');assert.equal(c.calendar.visitMinutes,45);
});
test('fixed sessions and legacy unmarked blocks preserve event treatment',()=>{
 const fixed=localPlace('1) Forest concert — North valley — PLACE: FIXED 2027-01-02 10:00–11:00');assert.equal(fixed.kind,'event');assert.equal(fixed.calendar.type,'fixed');
 const legacy=localPlace('1) Forest park — North valley — UNKNOWN\nالمدة: 45 دقيقة');assert.equal(legacy.kind,'event');
});

test('citation text cannot turn a permanent place without hours into a dated session',()=>{
 const c=localPlace('1) Forest park — North valley — PLACE: UNKNOWN ([source 09:00–14:00](https://example.org/2027-01-02))\nالمدة: 45 دقيقة');
 assert.equal(c.kind,'place');assert.equal(c.calendar.type,'unknown');assert.equal(c.calendar.openingStart,null);
});
test('citation scanning accepts long whitespace and ignores incomplete markers without backtracking',()=>{
 const c=extractLocal([{id:'e1',excerpt:'1) Forest park — North valley — PLACE: UNKNOWN'+' '.repeat(10000)+'([source 09:00–14:00](https://example.org/)'}]).activities[0];
 assert.equal(c.kind,'place');assert.equal(c.start,null);
 const incomplete=extractLocal([{id:'e1',excerpt:'1) Forest park — North valley — PLACE: UNKNOWN'+' (['.repeat(10000)}]).activities[0];assert.equal(incomplete.kind,'place');assert.equal(incomplete.start,null);
});
