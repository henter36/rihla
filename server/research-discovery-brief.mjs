// Deterministic search targets, not assertions that any experience exists.
import {daysIn} from './research-calendar.mjs';
import {activityPolicy} from './research-activity-preferences.mjs';
const tracks=[
 {id:'local_calendar',interests:['culture','local_experiences','history'],focus:'municipal and neighborhood calendars, seasonal festivals, association events, temporary exhibitions'},
 {id:'heritage_transport',interests:['family','history','local_experiences'],focus:'heritage railway, miniature train, scenic boat, funicular, unusual local transport experiences'},
 {id:'hands_on',interests:['workshops','art','family','local_experiences'],focus:'small workshops, artisan studios, guided making experiences, local producers and demonstrations'},
 {id:'nature',interests:['nature','sport','family'],focus:'nature reserves, short trails, gardens, outdoor play and guided nature visits'},
 {id:'living_heritage',interests:['history','culture','art'],focus:'historic villages, local heritage visits, small museums and independent cultural centers'},
 {id:'local_food_markets',interests:['markets','food'],focus:'specific weekly markets, food producers, local food experiences, specialty shops'},
 {id:'family_play',interests:['family','sport'],focus:'age-appropriate playgrounds, indoor play, interactive museums and family events'},
 {id:'shopping_design',interests:['shopping','art'],focus:'independent design stores, contemporary markets, shopping streets and distinctive retail'}
];
const weekday=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const trackHints={
 heritage_transport:/train|railway|ferrocarril|tren|trenet|funicular|قطار|تلفريك|قارب|boat|barca/iu,
 local_calendar:/festival|festa|fiesta|agenda|event|concert|مهرجان|فعالية|احتفال/iu,
 hands_on:/workshop|taller|atelier|artisan|producer|productor|ورشة|حرف|منتج/iu,
 family_play:/playground|indoor play|infantil|children|kids|ألعاب|اطفال|أطفال/iu
};
export function discoveryBrief(input,{uncoveredDates,cards=[]}={}){
 const dates=daysIn(input??{}),requested=Array.isArray(uncoveredDates)?new Set(uncoveredDates):null;
 const targetDates=dates.filter(d=>!requested||requested.has(d));
 const p=input?.activityPreferences??{},interests=Array.isArray(p.interests)?p.interests:[],lower=Array.isArray(p.deprioritize)?p.deprioritize:[];
 const observed=Array.isArray(cards)?cards.filter(c=>typeof c?.id==='string'&&typeof c.name==='string'&&typeof c.place==='string').slice(0,100):[];
 // Classify existing candidates only as weak search-diversity hints.
 const decisions=activityPolicy(observed,{}).decisions;
 const ranked=tracks.map((t,i)=>{
  const count=observed.filter(c=>t.interests.some(k=>decisions.get(c.id)?.tags.includes(k))||trackHints[t.id]?.test(c.name)).length;
  const preferred=t.interests.filter(k=>interests.includes(k)).length,less=t.interests.filter(k=>lower.includes(k)).length;
  return {...t,index:i,observedHints:count,score:preferred*5-less*5-(requested?Math.min(count,5)*2:0)};
 }).sort((a,b)=>b.score-a.score||a.index-b.index);
 return {dateTargets:targetDates.map(date=>({date,weekday:weekday[new Date(date+'T12:00:00Z').getUTCDay()]})),searchTracks:ranked.map(({id,focus,observedHints})=>({id,focus,observedHints})),prioritizeInterests:interests,lowerPriorityInterests:lower,childrenAges:Array.isArray(p.childAges)?p.childAges:[],requireAgeEvidence:p.requireAgeEvidence===true,searchApproach:'Search in the destination languages; prefer specific local dates, neighborhood or organizer calendars, distinct experiences and actual venue names. Check holiday exceptions and closing days. Use lower-ranked tracks when stronger matches are unavailable. Do not fill quotas or repeat similar markets at the expense of variety. Geographic proximity is a search hint, not a route estimate.',semantics:'search_targets_not_verified_availability'};
}
