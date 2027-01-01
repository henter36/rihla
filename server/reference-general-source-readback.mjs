// Read an already-owned projected trip through its original request binding.
// Independent of conversion execution, rates, grant, mode and browser adapter.
import {fail,uuid} from './reference-general-rehearsal-record.mjs';

const invalid=()=>fail('REFERENCE_CONVERSION_INVALID');
const stale=()=>fail('REFERENCE_CONVERSION_STALE');
const missing=()=>fail('GENERAL_TRIP_NOT_FOUND');
const conflict=()=>fail('GENERAL_TRIP_CONFLICT');

function currentDateContext(input,trip){
 if(input?.requestId!==trip.requestId)throw conflict();
 return {requestId:input.requestId,startDate:input.startDate??null,endDate:input.endDate??null};
}
function convertedDateContext(api,source,trip){
 const from=trip.convertedFrom,state=api.recoverDateConversionRequest(trip.requestId),bound=state.snapshot.source,receipt=state.receipt;
 if(!from||!receipt||from.requestId!==source.requestId||from.receiptId!==source.receipt.receiptId||
  state.requestId!==trip.requestId||state.status!=='date_conversion_completed'||receipt.receiptId!==trip.receiptId||
  bound.tripId!==trip.id||bound.requestId!==source.requestId||bound.receiptId!==source.receipt.receiptId||
  bound.baseRevision!==from.revision||trip.revision<=from.revision)throw conflict();
 const context=currentDateContext(receipt.conversion.input,trip);
 if(context.startDate!==trip.startDate||context.endDate!==trip.endDate)throw conflict();
 return context;
}
// The owner session supplies sourceRequestId from its authenticated binding,
// never from a browser body. listForRequest checks the durable source link
// and resolves the actual trip revision even after the request ID changes.
export function readSavedForSource(api,sourceRequestId,tripId,expectedRevision){
 if(!uuid(sourceRequestId)||!uuid(tripId)||expectedRevision!==undefined&&
  (!Number.isSafeInteger(expectedRevision)||expectedRevision<2))throw invalid();
 const source=api.recover(sourceRequestId);
 if(source.status!=='completed'||!source.receipt)throw missing();
 const matches=api.trips.listForRequest(source.requestId).filter(trip=>trip.id===tripId);
 if(matches.length!==1||matches[0].status!=='projected')throw missing();
 const [trip]=matches;
 if(expectedRevision!==undefined&&trip.revision!==expectedRevision)throw stale();
 let dateContext;
 if(trip.requestId===source.requestId){
  if(trip.receiptId!==source.receipt.receiptId)throw conflict();
  dateContext=currentDateContext(api.result(source.requestId).context?.input,trip);
 }else dateContext=convertedDateContext(api,source,trip);
 return {sourceRequestId:source.requestId,currentRequestId:trip.requestId,trip,dateContext};
}
