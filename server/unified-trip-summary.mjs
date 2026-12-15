// Minimal projection of an already validated saved trip.
export function unifiedTripSummary(trip){
 const item={id:trip.id,revision:trip.revision,kind:trip.kind,destination:trip.context.destination,timing:trip.timing};
 if(trip.kind==='flexible'&&trip.plan.suggestedDates){item.suggestedDates=trip.plan.suggestedDates}
 return item;
}
