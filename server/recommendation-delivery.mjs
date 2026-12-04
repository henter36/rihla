// #5: explicitly enabled delivery integration. No provider responses or private
// trip objects go to the ledger. This adapter only prepares typed observations
// for the two structured recommendation surfaces with known provenance.
import {randomUUID} from 'node:crypto';
const MAX=100;
const safeText=x=>typeof x==='string'&&x.length>0&&x.length<=500&&!/[\x00-\x1f\x7f]/.test(x);
function publicURL(x){
 try{const u=new URL(x);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash?u.href:null}catch{return null}
}
function sourceCandidate(name,place,urls){
 if(!safeText(name)||!safeText(place))return null;
 const sourceUrls=[...new Set(urls.map(publicURL).filter(Boolean))].slice(0,12);
 return sourceUrls.length?{name,place,sourceUrls}:null;
}
function researchCards(data){
 if(data?.status!=='cited_candidates'||!Array.isArray(data.cards))return [];
 return data.cards.slice(0,MAX).map(c=>sourceCandidate(c.name,c.place,[c.source?.url,...(Array.isArray(c.sources)?c.sources.slice(0,12).map(s=>s.url):[])])).filter(Boolean);
}
function scheduledResearch(data){
 const m=data?.model;
 if(data?.status!=='itinerary_draft'||m?.kind!=='research_draft'||!Array.isArray(m.days)||!Array.isArray(m.candidates)||!Array.isArray(m.sources))return [];
 const candidates=new Map(m.candidates.map(c=>[c.activityId,c])),sources=new Map(m.sources.map(s=>[s.id,s]));
 const seen=new Set(),out=[];
 for(const d of m.days)for(const i of d.items??[]){
  if(i.kind!=='activity'||i.completed||i.provenance==='user_added'||!Array.isArray(i.sourceIds)||!i.sourceIds.length||seen.has(i.activityId))continue;
  const c=candidates.get(i.activityId);
  if(!c||c.status!=='tentative_review_window'||c.name!==i.title||c.place!==i.place)continue;
  const item=sourceCandidate(c.name,c.place,i.sourceIds.slice(0,12).map(id=>sources.get(id)).filter(s=>s?.activityId===i.activityId).map(s=>s.url));
  if(item){seen.add(i.activityId);out.push(item)}
  if(out.length>=MAX)return out;
 }
 return out;
}
export function createRecommendationDelivery({ledger,engineVersion,resolveResearch,nearbyAggregateGrantId,onOutcome}={}){
 if(typeof ledger?.recordDelivered!=='function'||typeof engineVersion!=='string')throw Error('RECOMMENDATION_DELIVERY_CONFIG_INVALID');
 const report=(surface,status)=>{try{onOutcome?.({surface,status})}catch{/* never fail delivery */}};
 const record=(event)=>{try{const r=ledger.recordDelivered(event);report(event.surface,r.status)}catch{report(event.surface,'record_failed')}};
 return Object.freeze({
  attach(res,{method,path,status,data}){
   if(status<200||status>=300)return;
   let surface,events=[];
   try{
    if(method==='POST'&&path==='/discover/nearby'&&data?.status==='nearby_candidates'&&data.source==='Google Maps'&&Array.isArray(data.places)){
     surface='discovery';
     // Never pass names, place IDs, addresses, coordinates or request
     // data to the resolver or ledger for this provider. Aggregate only.
     if(!nearbyAggregateGrantId)return;
     events=data.places.slice(0,MAX).map(()=>({eventId:randomUUID(),grantId:nearbyAggregateGrantId,surface,engineVersion}));
    }else{
     let cards;
     if(method==='POST'&&path==='/research/activities'){surface='discovery';cards=researchCards(data)}
     else if(method==='POST'&&path==='/itineraries/generate'){surface='itinerary';cards=scheduledResearch(data)}
     else if(method==='GET'&&/^\/itineraries\/[a-f0-9-]{36}\/alternatives$/.test(path)&&data?.status==='conditional_alternatives'&&Array.isArray(data.cards)){
      surface='alternative';cards=data.cards.slice(0,MAX).filter(c=>c.status==='conditional_alternative'&&c.scheduleConfirmed===false&&Array.isArray(c.sourceUrls)).map(c=>sourceCandidate(c.name,c.place,c.sourceUrls)).filter(Boolean);
     }
     else return;
     if(typeof resolveResearch!=='function')return;
     // Resolver MUST be a trusted local source-rights/identity registry.
     // A citation, name, URL or LLM claim does not itself grant rights.
     for(const card of cards){
      try{
       const approved=resolveResearch(Object.freeze({...card,sourceUrls:Object.freeze(card.sourceUrls)}));
       if(!approved||typeof approved.grantId!=='string')continue;
       const event={eventId:randomUUID(),grantId:approved.grantId,surface,engineVersion};
       if(Object.hasOwn(approved,'observation'))event.observation=structuredClone(approved.observation);
       events.push(event);
      }catch{report(surface,'resolution_failed')}
     }
    }
    if(events.length)res.once('finish',()=>{for(const event of events)record(event)});
   }catch{if(surface)report(surface,'prepare_failed')}
  }
 });
}
