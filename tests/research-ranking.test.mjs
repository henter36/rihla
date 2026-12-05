import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateCandidate,marginalRank,diversityPenalty,RANKING} from '../server/research-ranking.mjs';
import {scheduleFlexibleCards} from '../server/research-scheduling.mjs';
import {activityPolicy} from '../server/research-activity-preferences.mjs';
const date='2027-01-03',now=Date.parse(date+'T08:00:00Z');
const day={id:'d',date,start:540,end:720,activities:[]};
const card=(id,name,place='Venue '+id)=>({id,name,place,calendar:{type:'daily',eligibleDates:[date],openingStart:'09:00',openingEnd:'12:00',visitMinutes:60,warnings:[]}});
const choice=c=>({day,activity:{id:c.id,start:540,duration:60}});
const field=(field,value)=>({field,value,status:'direct_text_observation',sourcePeriodYear:null,url:'https://example.org/event',evidence:'synthetic observation'});
test('fixed weights: duplicate or historical fields and missing geography cannot add evidence credit',()=>{
 const c=card('a','Museum'),bare=evaluateCandidate(c,choice(c));
 assert.equal(bare.values.proximity,null);assert.equal(bare.values.crowd,null);
 assert.equal(bare.score,RANKING.weights.opening);
 const history={...field('venue',c.place),sourcePeriodYear:2024};
 assert.equal(evaluateCandidate({...c,fields:[history]},choice(c)).score,bare.score);
 const good=field('venue',c.place),withEvidence=evaluateCandidate({...c,fields:[good]},choice(c));
 assert.ok(withEvidence.score>bare.score);
 assert.equal(evaluateCandidate({...c,fields:[good,good]},choice(c)).score,withEvidence.score);
});
test('route proximity only rewards known adjacent published points; measured crowd must be fresh and identity matched',()=>{
 const c=card('a','Museum'),anchor={id:'fixed',start:660,duration:30},o={day:{...day,activities:[anchor]},activity:{id:'a',start:540,duration:60}};
 const points=new Map([['a',{latitude:41.9,longitude:2.1}],['fixed',{latitude:41.9,longitude:2.101}]]);
 const near=evaluateCandidate(c,o,{points}),unknown=evaluateCandidate(c,o,{points:new Map([['a',points.get('a')]])});
 assert.ok(near.score>unknown.score);assert.equal(unknown.values.proximity,null);
 const measurement={id:c.id,name:c.name,place:c.place,date,start:540,end:600,checkedAt:new Date(now).toISOString(),expiresAt:new Date(now+3600000).toISOString(),sourceUrl:'https://example.org/crowd',status:'measured',occupancyFraction:0.25};
 const measured=evaluateCandidate(c,o,{crowd:new Map([['a',measurement]]),now});
 assert.equal(measured.values.crowd,0.75);
 assert.equal(evaluateCandidate(c,o,{crowd:new Map([['a',measurement]]),now:now+3600000}).values.crowd,null);
 assert.equal(evaluateCandidate(c,o,{crowd:new Map([['a',{...measurement,place:'Other'}]]),now}).values.crowd,null);
});
test('MMR rewards proven lexical variety, never missing labels or duplicated place',()=>{
 const museum={place:'A',tags:['culture']},other={place:'B',tags:['culture']},park={place:'C',tags:['nature']};
 assert.ok(marginalRank(.5,park,[museum])>marginalRank(.5,other,[museum]));
 assert.equal(marginalRank(.5,{place:'D',tags:[]},[museum]),marginalRank(.5,other,[museum]));
 assert.equal(marginalRank(.5,{place:'A',tags:['nature']},[museum]),marginalRank(.5,other,[museum]));
 assert.ok(diversityPenalty([museum,park])<diversityPenalty([museum,other]));
});
test('allocator uses source relevance and variety under capacity while preserving hard exclusion',()=>{
 const cards=[card('a','Museum'),card('b','Museum'),card('c','Park'),card('closed','Market')];
 cards[0].fields=[field('venue',cards[0].place)];
 cards[3].calendar.eligibleDates=[];
 const ds=[structuredClone(day)],policy=activityPolicy(cards,{maxDailyActivities:2});
 scheduleFlexibleCards(cards,ds,{policy});
 assert.deepEqual(ds[0].activities.map(a=>a.id),['a','c']);
 const restricted=[structuredClone(day)];scheduleFlexibleCards(cards,restricted,{policy:activityPolicy(cards,{maxDailyActivities:1,excludedActivityIds:['a']})});
 assert.equal(restricted[0].activities.length,1);assert.notEqual(restricted[0].activities[0].id,'a');
});

test('explicit excluded dates and conflicted review dates cannot be ranked into a slot',()=>{
 const cards=[card('a','Museum'),card('b','Park'),card('c','Market')];
 cards[0].calendar.excludedDates=[date];
 cards[1].sourceReview={conflicts:[date]};
 const ds=[structuredClone(day)];
 const r=scheduleFlexibleCards(cards,ds,{policy:activityPolicy(cards,{interests:['culture','nature']})});
 assert.deepEqual(ds[0].activities.map(a=>a.id),['c']);
 assert.equal(r.withheld.length,2);
 assert.ok(r.withheld.every(x=>x.reason==='DATE_EXCLUDED_OR_CONFLICTING'));
});
