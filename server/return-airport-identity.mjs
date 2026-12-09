// #383: resolve an airport through an explicitly configured identity source.
// Text-search ranking alone cannot establish IATA code, timezone or terminal.
// The trusted lookup adapter is responsible for authenticating its source;
// this function only validates and matches normalized request-local records.
const code=x=>typeof x==='string'&&/^[A-Z]{3}$/.test(x);
const label=(x,n)=>typeof x==='string'&&x.trim().length>0&&x.length<=n&&!/[<>\x00-\x1f\x7f]/.test(x);
const placeId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(x);
function zone(x){
 if(!label(x,120))return false;
 try{new Intl.DateTimeFormat('en',{timeZone:x});return true}catch{return false}
}
function source(x){
 if(typeof x!=='string')return false;
 try{const u=new URL(x);return u.protocol==='https:'&&!u.username&&!u.password}catch{return false}
}
function matching(row,flight){
 return row!=null&&row.airport===flight.airport&&row.zone===flight.zone&&(row.terminal??null)===(flight.terminal??null)&&placeId(row.placeId)&&label(row.label,300)&&source(row.sourceUrl);
}
export async function resolveReturnAirport(flight,{lookupAirport}={}){
 if(!['traveler_reported','linked_user_confirmed'].includes(flight?.evidence)||!code(flight.airport)||!zone(flight.zone)||typeof lookupAirport!=='function')return null;
 if(flight.terminal!=null&&!label(flight.terminal,80))return null;
 // Do not send passenger data, booking reference, trip ID or flight time.
 let rows;
 try{rows=await lookupAirport({airport:flight.airport,terminal:flight.terminal??null})}catch{return null}
 if(!Array.isArray(rows))return null;
 const matches=rows.filter(row=>matching(row,flight));
 const ids=new Set(matches.map(row=>row.placeId));
 if(ids.size!==1)return null;
 const row=matches[0];
 return {airport:row.airport,zone:row.zone,terminal:row.terminal??null,placeId:row.placeId,label:row.label};
}
