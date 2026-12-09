// #383: resolve destination identity from trusted, request-local lookup
// results. A text search ranking is not proof of airport or home identity.
const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(x);
const label=x=>typeof x==='string'&&x.trim().length>0&&x.length<=300;
const airport=x=>typeof x==='string'&&/^[A-Z]{3}$/.test(x);
const point=(name,source,placeId=null)=>({label:name,source,placeId});
function airDestination(flight,resolved,choice){
 if(!airport(flight.airport)||!['linked_user_confirmed','traveler_reported'].includes(flight.evidence))return null;
 const source=flight.evidence==='linked_user_confirmed'?'linked_flight':'traveler_reported_flight';
 const name=flight.airport+(label(flight.terminal)?' — '+flight.terminal:'');
 // The lookup must establish the airport code, zone and (when stated)
 // terminal identity; a similarly named airport is not interchangeable.
 if(!resolved)return point(name,source);
 const explicit=choice?.kind==='selected_airport';
 if(explicit&&(choice.airport!==flight.airport||(choice.terminal??null)!==(flight.terminal??null)||choice.placeId!==resolved.placeId||resolved.travelerSelected!==true))return point(name,source);
 const matches=resolved.airport===flight.airport&&resolved.zone===flight.zone&&(!flight.terminal||resolved.terminal===flight.terminal)&&validId(resolved.placeId)&&label(resolved.label);
 return point(matches?resolved.label:name,source,matches?resolved.placeId:null);
}
function homeDestination(home,resolved){
 if(!home||!label(home.city))return null;
 const name=[home.city,home.country].filter(value=>label(value)).join('، ');
 if(!resolved)return point(name,'home_base');
 const matches=resolved.city===home.city&&(!home.country||resolved.country===home.country)&&validId(resolved.placeId)&&label(resolved.label);
 return point(matches?resolved.label:name,'home_base',matches?resolved.placeId:null);
}
// The requested ground destination applies only when there is no selected
// flight; an airport-bound preview cannot silently route to a home city.
export function returnDestination({flight=null,choice={kind:'home_base'},homeBase=null,resolved=null}={}){
 if(flight)return airDestination(flight,resolved,choice);
 if(!choice)return null;
 if(choice.kind==='home_base')return homeDestination(homeBase,resolved);
 if(resolved&&choice.kind==='selected_place'&&validId(choice.placeId)&&resolved.placeId===choice.placeId&&label(resolved.label)){
  return point(resolved.label,'selected_place',choice.placeId);
 }
 return null;
}
