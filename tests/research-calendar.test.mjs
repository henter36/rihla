import test from 'node:test';
import assert from 'node:assert/strict';
import {evidenceSegments,normalizeActivities,buildPreview} from '../server/research-plan.mjs';
const input={destination:'Girona',startDate:'2027-01-01',endDate:'2027-01-03'};
const plan={basePlace:'Hotel',zone:'Europe/Madrid',mode:'walk',start:540,end:1200};
const texts=[
 "1) Market A — Square A — 2026-11-27 إلى 2027-01-05؛ 10:30–21:00؛ مغلق 2027-01-01. SOURCE_A\n\nزيارة 45–120 دقيقة. SOURCE_A2",
 "2) IMAGINA / Ice rink — Hall B — مواسم سابقة حتى 2027-01-06. SOURCE_B",
 "3) Exhibit C — Square C — 2026-12-11 إلى 2027-01-07؛ مواعيد غير مؤكدة. SOURCE_C",
 "4) Flowers — Street D — كل أيام السبت (tots els dissabtes)؛ 09:00–14:00. SOURCE_D\n\nزيارة 30–60 دقيقة. SOURCE_D2",
 "5) Exchange — Square E — كل أيام السبت؛ ساعات تقريبية 09:00–14:00. SOURCE_E\n\nزيارة 30–90 دقيقة.",
 "6) River Market — Park F — Tots els dimarts i dissabtes؛ صباحي. SOURCE_F\n\nزيارة 45–120 دقيقة."
];
const text=texts.join('\n\n')+'\n\nملاحظات مهمة\nلا تستخدمها كموعد. SOURCE_TAIL';
const annotations=[...text.matchAll(/SOURCE_[A-Z]+\d*/g)].map(m=>({url:'https://example.org/'+m[0],start_index:Array.from(text.slice(0,m.index)).length,end_index:Array.from(text.slice(0,m.index+m[0].length)).length}));
const segments=evidenceSegments({citationParts:[{text,annotations}]});
const base={kind:'event',description:'مرشح',date:null,dateFrom:null,dateTo:null,start:null,end:null,priceText:null,bookingUrl:null,weekdays:[],excludedDates:[],visitMinutes:null,dateEvidence:null,hoursEvidence:null,recurrenceEvidence:null,durationEvidence:null,exclusionsEvidence:null};
const cardsRaw=[
 {...base,evidenceId:'e1',quote:'Market A — Square A',name:'Market A',place:'Square A',scheduleType:'range',dateFrom:'2026-11-27',dateTo:'2027-01-05',dateEvidence:'2026-11-27 إلى 2027-01-05',start:'10:30',end:'21:00',hoursEvidence:'10:30–21:00',visitMinutes:60,durationEvidence:'زيارة 45–120 دقيقة',excludedDates:['2027-01-01'],exclusionsEvidence:'مغلق 2027-01-01'},
 {...base,evidenceId:'e2',quote:'IMAGINA / Ice rink — Hall B',name:'IMAGINA / Ice rink',place:'Hall B',scheduleType:'unknown'},
 {...base,evidenceId:'e3',quote:'Exhibit C — Square C',name:'Exhibit C',place:'Square C',scheduleType:'range',dateFrom:'2026-12-11',dateTo:'2027-01-07',dateEvidence:'2026-12-11 إلى 2027-01-07'},
 {...base,evidenceId:'e4',quote:'Flowers — Street D',name:'Flowers',place:'Street D',scheduleType:'weekly',weekdays:[6],recurrenceEvidence:'كل أيام السبت (tots els dissabtes)',start:'09:00',end:'14:00',hoursEvidence:'09:00–14:00',visitMinutes:45,durationEvidence:'زيارة 30–60 دقيقة'},
 {...base,evidenceId:'e5',quote:'Exchange — Square E',name:'Exchange',place:'Square E',scheduleType:'weekly',weekdays:[6],recurrenceEvidence:'كل أيام السبت',start:'09:00',end:'14:00',hoursEvidence:'ساعات تقريبية 09:00–14:00',visitMinutes:30,durationEvidence:'زيارة 30–90 دقيقة'},
 {...base,evidenceId:'e6',quote:'River Market — Park F',name:'River Market',place:'Park F',scheduleType:'weekly',weekdays:[2,6],recurrenceEvidence:'Tots els dimarts i dissabtes',visitMinutes:60,durationEvidence:'زيارة 45–120 دقيقة'}
];
const result=()=>normalizeActivities({activities:cardsRaw},segments,input);
test('numbered multi-paragraph evidence groups sources without mixing activities or tail notes',()=>{assert.equal(segments.length,6);assert.equal(segments[0].sources.length,2);assert.ok(segments[0].excerpt.includes('زيارة 45–120 دقيقة'));assert.ok(!segments[0].excerpt.includes('Hall B'));assert.ok(!segments[5].excerpt.includes('ملاحظات مهمة'))});
test('six Girona-style fixture candidates survive without requiring one paragraph',()=>{const r=result();assert.equal(r.cards.length,6);assert.equal(r.rejected,0);assert.deepEqual(r.cards[0].calendar.eligibleDates,['2027-01-02','2027-01-03']);assert.equal(r.cards[0].calendar.exceptionCheckPending,true)});
test('weekly recurrence is calculated by local calendar and hours are not duration',()=>{const c=result().cards[3];assert.deepEqual(c.calendar.eligibleDates,['2027-01-02']);assert.equal(c.calendar.visitMinutes,45);assert.equal(c.calendar.openingEnd,'14:00');assert.equal(c.durationMinutes,null)});
test('flexible draft excludes closures, uncertain hours, and missing times; warns empty days',()=>{const r=buildPreview(result().cards,input,plan);assert.equal(r.canApprove,false);assert.equal(r.coverage.scheduledActivities,1);assert.equal(r.trip.days[1].activities[0].duration,45);assert.equal(r.trip.days[1].activities[0].fixed,undefined);assert.equal(r.coverage.emptyDays.length,2);assert.ok(r.issues.some(x=>x.code==='DAY_EMPTY'));assert.ok(r.issues.some(x=>x.code==='ROUTE_UNVERIFIED'))});
test('range event without closure warnings uses a flexible visit, not entire opening window',()=>{const x={...cardsRaw[0],evidenceId:'e1',excludedDates:[],exclusionsEvidence:null};const block={...segments[0],excerpt:segments[0].excerpt.replace('مغلق 2027-01-01','')};const c=normalizeActivities({activities:[x]},[block],input).cards[0];const r=buildPreview([c],input,plan);assert.equal(r.coverage.scheduledActivities,1);assert.equal(r.trip.days[0].activities[0].duration,60)});
test('unsupported fields remain unknown; identity from other activity rejected with reason',()=>{const r=normalizeActivities({activities:[{...cardsRaw[3],weekdays:[0],visitMinutes:180},{...cardsRaw[3],place:'Park F'}]},segments,input);assert.equal(r.cards[0].calendar.eligibleDates.length,0);assert.equal(r.cards[0].calendar.visitMinutes,null);assert.equal(r.rejections[0].reason,'IDENTITY_NOT_IN_BLOCK')});

test('explicit date ordering is chronological across year boundaries and independent of input ordering',async()=>{
 const {closureDates,compareIsoDates}=await import('../server/research-calendar.mjs');
 assert.deepEqual(['2027-01-10','2026-12-31','2027-01-02','2027-01-01'].sort(compareIsoDates),['2026-12-31','2027-01-01','2027-01-02','2027-01-10']);
 assert.deepEqual(closureDates('closed 2027-01-10 and 2026-12-31 and 2027-01-02','2026-12-01','2027-01-31').dates,['2026-12-31','2027-01-02','2027-01-10']);
});
