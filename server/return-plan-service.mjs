// Internal composition only; no public endpoint or implicit paid route adapter.
import {configuredGoogleAirportLookup} from './airport-provider.mjs';
import {configuredAirportCandidates} from './airport-candidates.mjs';
import {previewOwnedReturnPlanWithRoutes} from './return-plan-owner-routing.mjs';
async function lookupOne(lookup,hint){
 if(!hint||typeof lookup!=='function')return null;
 let rows;
 try{rows=await lookup(hint)}catch{return null}
 if(!Array.isArray(rows)||rows.length!==1)return null;
 const row=rows[0];
 return row!=null&&row.airport===hint.airport&&(row.terminal??null)===hint.terminal?row:null;
}
function candidateSummary(row){
 const {airport,ident,name,country,city,type,scheduledService,sourceUrl}=row;
 return {airport,ident,name,country,city,type,scheduledService,sourceUrl,reviewRequired:true};
}
export function createReturnPlanService({lookupAirport,airportCatalog,route,lookupSelectedAirport,env,fetcher}={}){
 return Object.freeze({
  async prepare(store,tripId,request){
   const input=structuredClone(request),first=store.readReturnPlanRouting(tripId,input,{});
   const identity=await lookupOne(lookupAirport,first.departureLookup);
   const latest=store.readReturnPlanRouting(tripId,input,identity?{airportIdentity:identity}:{});
   if(latest.fingerprint!==first.fingerprint)throw Object.assign(new Error('RETURN_CONTEXT_STALE'),{code:'RETURN_CONTEXT_STALE',status:409});
   const departureReview=latest.departureReview,code=first.departureLookup?.airport??latest.preview.flight?.airport;
   return {preview:latest.preview,departureReview,airportCandidates:departureReview||!code?[]:(airportCatalog?.lookup(code)??[]).map(candidateSummary)};
  },
  preview(store,tripId,request,evidence={}){
   return previewOwnedReturnPlanWithRoutes(store,tripId,request,evidence,{lookupAirport,lookupSelectedAirport,route,env,fetcher});
  }
 });
}
export function configuredReturnPlanService({env=process.env,fetcher=fetch,route,ledger,clock,signal}={}){
 return createReturnPlanService({lookupAirport:configuredGoogleAirportLookup({env,fetcher,ledger,clock,signal}),airportCatalog:configuredAirportCandidates({env}),route,env,fetcher});
}
