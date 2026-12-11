// Internal T1 fact projection. The caller must supply observations from
// trusted server adapters, never rows copied from the model response.
// Exact matching is deliberately conservative: missing evidence remains a
// conditional fact, not a reason to discard a visit or regenerate its day.
import {isDeepStrictEqual} from 'node:util';

const nonblank=value=>typeof value==='string'&&value.trim().length>0;
const bases=new Set(['source_reported','model_estimate','traveler','unknown']);

function hasScope(row){
 return row!=null&&nonblank(row.subjectId)&&nonblank(row.identity)&&nonblank(row.field)&&
  (row.date===null||nonblank(row.date));
}
function sameScope(claim,row){
 return hasScope(row)&&claim.subjectId===row.subjectId&&claim.identity===row.identity&&
  claim.field===row.field&&claim.date===row.date;
}
function validStamp(value){
 return nonblank(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
}
function trustedRow(row,basis){
 if(row==null||row.basis!==basis||!validStamp(row.checkedAt)||row.value==null){return false}
 return basis==='traveler'||nonblank(row.sourceId);
}
function unchecked(basis){
 return {basis,verification:'unchecked',sourceIds:[],checkedAt:null};
}
function projectRows(basis,value,rows){
 if(!rows.length){return unchecked(basis)}
 const matching=rows.filter(row=>isDeepStrictEqual(row.value,value));
 const verification=matching.length===rows.length?'supported':'conflicting';
 const sourceIds=basis==='source_reported'?[...new Set(rows.map(row=>row.sourceId))]:[];
 let checkedAt='';
 for(const row of rows){
  if(row.checkedAt>checkedAt){checkedAt=row.checkedAt}
 }
 return {basis,verification,sourceIds,checkedAt};
}

// Scope includes the actual place/activity identity and applicable local
// date, not just a model-generated identifier or URL. The observation value
// must be the exact field value. This establishes support, not availability,
// publisher authority, safety, a route receipt or permission to book.
export function projectReferenceFact(claim,observations=[]){
 const basis=bases.has(claim?.basis)?claim.basis:'unknown';
 if(basis==='unknown'||basis==='model_estimate'){return unchecked(basis)}
 if(!hasScope(claim)||claim.value==null||!Array.isArray(observations)){
  return unchecked(basis==='traveler'?'unknown':basis);
 }
 const rows=observations.filter(row=>sameScope(claim,row)&&trustedRow(row,basis));
 // A model cannot turn its own attribution into a statement by the traveler.
 if(basis==='traveler'&&!rows.length){return unchecked('unknown')}
 return projectRows(basis,claim.value,rows);
}
