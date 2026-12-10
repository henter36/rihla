// Internal composition only; no public endpoint or implicit paid route adapter.
import {configuredGoogleAirportLookup,createGoogleSelectedAirportLookup} from './airport-provider.mjs';
import {configuredAirportCandidates} from './airport-candidates.mjs';
import {configuredReturnDefaults} from './return-plan-config.mjs';
import {checkPlaceId} from './place-id-check.mjs';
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
export function createReturnPlanService({lookupAirport,airportCatalog,route,lookupSelectedAirport,lookupPlace,lookupHomeBase,defaults,env,fetcher}={}){
 const service={
  async prepare(store,tripId,request){
   const input=structuredClone(request),first=store.readReturnPlanRouting(tripId,input,{});
   const identity=await lookupOne(lookupAirport,first.departureLookup);
   const latest=store.readReturnPlanRouting(tripId,input,identity?{airportIdentity:identity}:{});
   if(latest.fingerprint!==first.fingerprint)throw Object.assign(new Error('RETURN_CONTEXT_STALE'),{code:'RETURN_CONTEXT_STALE',status:409});
   const departureReview=latest.departureReview,code=first.departureLookup?.airport??latest.preview.flight?.airport;
   return {preview:latest.preview,departureReview,airportCandidates:departureReview||!code?[]:(airportCatalog?.lookup(code)??[]).map(row=>candidateSummary(row))};
  },
  preview(store,tripId,request,evidence={}){
   return previewOwnedReturnPlanWithRoutes(store,tripId,request,{...evidence,defaults:evidence.defaults??defaults},{lookupAirport,lookupSelectedAirport,lookupPlace,lookupHomeBase,route,env,fetcher});
  },
  async evaluate(store,tripId,request,evidence={}){
   const input=structuredClone(request);
   const initial=store.readReturnPlanRouting(tripId,input,{});
   if(initial.preview.status==='needs_departure_details'){
    const prepared=await service.prepare(store,tripId,input);
    return {...prepared.preview,departureReview:prepared.departureReview,airportCandidates:prepared.airportCandidates};
   }
   const preview=await service.preview(store,tripId,input,evidence);
   const code=preview.flight?.airport;
   const airportCandidates=preview.status==='needs_destination'&&code?(airportCatalog?.lookup(code)??[]).map(row=>candidateSummary(row)):[];
   return {...preview,departureReview:null,airportCandidates};
  }
 };
 return Object.freeze(service);
}
export function configuredReturnPlanService({env=process.env,fetcher=fetch,route,ledger,clock,signal,allowSelectedAirportLookup=false,allowSelectedPlaceLookup=false,lookupHomeBase}={}){
 const options={env,fetcher,ledger,clock,signal};
 const lookupSelectedAirport=allowSelectedAirportLookup===true?createGoogleSelectedAirportLookup(options):undefined;
 const lookupPlace=allowSelectedPlaceLookup===true?async ({placeId})=>{
  const result=await checkPlaceId(placeId,options);
  return result.status==='valid'?{placeId,label:'المكان الذي اخترته'}:null;
 }:undefined;
 const routeWithContext=typeof route==='function'?(input,context)=>route(input,{...context,ledger,signal}):undefined;
 return createReturnPlanService({lookupAirport:configuredGoogleAirportLookup(options),airportCatalog:configuredAirportCandidates({env}),lookupSelectedAirport,lookupPlace,lookupHomeBase,defaults:configuredReturnDefaults(env),route:routeWithContext,env,fetcher});
}
