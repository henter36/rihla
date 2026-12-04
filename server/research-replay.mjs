// Reuse previously saved candidate discovery only for an identical trip.
const key=c=>[c.name,c.place].map(s=>String(s??'').normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ')).join('|');
const valid=c=>c&&typeof c.id==='string'&&/^unified-supplement-\d+$/.test(c.id)&&typeof c.name==='string'&&c.name.trim()&&typeof c.place==='string'&&c.place.trim()&&Array.isArray(c.sources)&&c.sources.length&&c.calendar&&typeof c.calendar==='object';
// The original enrichment is not mutated. Historical snapshots never
// transfer reviewed windows, authority, booking or approval to new candidates.
export function restoreSupplement(saved,previous){
 if(!saved?.result||!Array.isArray(saved.result.cards))throw Error('INVALID_SAVED_ENRICHMENT');
 if(!previous||JSON.stringify(saved.input)!==JSON.stringify(previous.input))return saved;
 const prior=previous.result;
 if(prior?.status!=='unified_historical_draft'||!Array.isArray(prior.supplementalCandidates))return saved;
 const supplementalCandidates=[...(saved.result.supplementalCandidates??[])].slice(0,6);
 const seen=new Set([...saved.result.cards,...supplementalCandidates].map(key));
 const ids=new Set([...saved.result.cards,...supplementalCandidates].map(c=>c.id));
 for(const c of prior.supplementalCandidates){
  if(supplementalCandidates.length>=6)break;
  if(!valid(c)||seen.has(key(c))||ids.has(c.id))continue;
  seen.add(key(c));ids.add(c.id);
  supplementalCandidates.push({...c,sourceReview:{status:'not_reviewed',independentOrganizerConfirmation:false}});
 }
 return {...saved,result:{...saved.result,supplementalCandidates},previousSupplement:{attempt:prior.supplementAttempt?.status==='skipped'?(prior.previousSupplementAttempt??null):(prior.supplementAttempt??prior.previousSupplementAttempt??null),report:prior.supplementReport??null}};
}
export function nextSupplementId(cards){
 const ids=new Set(cards.map(c=>c.id));let n=1;
 while(ids.has('unified-supplement-'+n))n++;
 return 'unified-supplement-'+n;
}
export function venueNeedsResolution(place){
 const p=String(place??'').trim();
 return !p||/^(?:unknown|desconocido|desconegut|غير معروف|غير محدد|visita guiada|guided tour|guided visit|taller|workshop|museum|museu|activity|نشاط|جولة إرشادية)$/i.test(p);
}
