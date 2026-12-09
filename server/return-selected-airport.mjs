// Explicit traveler choice is not independent proof of IATA identity.
// Trusted adapter checks the actual place type, name and timezone.
export async function resolveSelectedReturnAirport(flight,choice,{lookupSelectedAirport}={}){
 if(!flight||choice?.kind!=='selected_airport'||choice.confirm!==true||typeof lookupSelectedAirport!=='function')return null;
 if(choice.airport!==flight.airport||(choice.terminal??null)!==(flight.terminal??null))return null;
 let row;
 try{row=await lookupSelectedAirport({placeId:choice.placeId})}catch{return null}
 if(!row||row.placeId!==choice.placeId||row.zone!==flight.zone||!Array.isArray(row.types)||!row.types.includes('airport'))return null;
 if(typeof row.label!=='string'||!row.label.trim()||row.label.length>300)return null;
 return {airport:flight.airport,terminal:flight.terminal??null,placeId:row.placeId,zone:row.zone,label:row.label,travelerSelected:true};
}
