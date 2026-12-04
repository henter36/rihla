// Use only unambiguous published venue observations for a straight-line
// ordering hint. No entrance selection, travel-time prediction or routing.
import {coordinates} from './routing-point.mjs';
const norm=s=>typeof s==='string'?s.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase():'';
export function geographicPoints(records){
 const points=new Map();
 for(const c of records??[]){
  const x=c.identity;
  if(!x||x.activityId!==c.id||norm(x.venueName)!==norm(c.place)||x.locationStatus!=='published_point_review_required'||x.issues?.some(i=>['VENUE_POINT_CONFLICT','VENUE_LOCALITY_CONFLICT'].includes(i)))continue;
  const matches=(x.venueObservations??[]).filter(v=>norm(v.name)===norm(c.place)&&v.pointKind==='published_location_not_verified_entrance'&&v.sources?.some(s=>typeof s.url==='string'&&s.url.startsWith('https://')));
  const unique=new Map();
  for(const v of matches){const p=coordinates(v.point);if(p)unique.set(JSON.stringify(p),p)}
  if(unique.size===1)points.set(c.id,[...unique.values()][0]);
 }
 return points;
}
export function straightLineMeters(a,b){
 const rad=Math.PI/180,lat=(b.latitude-a.latitude)*rad,lng=(b.longitude-a.longitude)*rad;
 const h=Math.sin(lat/2)**2+Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.sin(lng/2)**2;
 return 6371008.8*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))));
}
export function knownChain(activities,points){
 const known=[...activities].sort((a,b)=>a.start-b.start||a.id.localeCompare(b.id)).map(a=>points.get(a.id)).filter(Boolean);
 return {meters:known.slice(1).reduce((n,p,i)=>n+straightLineMeters(known[i],p),0),count:known.length};
}
export function geographySummary(days,points){
 const chains=days.map(d=>knownChain(d.activities,points)),count=chains.reduce((n,c)=>n+c.count,0),total=days.reduce((n,d)=>n+d.activities.length,0);
 const pairs=chains.reduce((n,c)=>n+Math.max(0,c.count-1),0);
 return {knownActivityCount:count,totalActivityCount:total,knownPairCount:pairs,knownActivityChainMeters:pairs?Math.round(chains.reduce((n,c)=>n+c.meters,0)):null,includesBaseOrActualRoute:false,kind:'published_points_straight_line_hint'};
}
