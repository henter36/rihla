import {readFileSync} from 'node:fs';
import {referenceWholeTaskDefinition} from '../../server/reference-whole-task-definition.mjs';

// Independent copy of the approved contract example as unverified model claims.
export const ex=JSON.parse(readFileSync(new URL('../../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const omit=(value,keys)=>Object.fromEntries(Object.entries(value).filter(([key])=>!keys.includes(key)));
const proposalFields=['origin','bookingStatus','protectedBookingId'];
function modelClaim(value){
 if(Array.isArray(value))return value.map(item=>modelClaim(item));
 if(value===null||typeof value!=='object')return value;
 if(Object.hasOwn(value,'verification'))return {basis:value.basis,citations:[]};
 return Object.fromEntries(Object.entries(value).filter(([key])=>key!=='fetchedAt').map(([key,item])=>[key,modelClaim(item)]));
}
export function rawPlan(){
 const source=structuredClone(ex.draft.journey);
 const journey=omit(source,['version','startDate','endDate','travelers','referencePlan','bookingExecuted']);
 journey.travelSegments=journey.travelSegments.map(segment=>omit(segment,proposalFields));
 journey.lodging=journey.lodging.map(group=>({...omit(group,['selection']),
  options:group.options.map(option=>omit(option,[...proposalFields,'sourceIds']))}));
 const days=source.referencePlan.days.map(day=>({...day,visits:day.visits.map(visit=>omit(visit,['readiness'])),
  legs:day.legs.map(leg=>omit(leg,['cost','costEvidence','alternatives']))}));
 return modelClaim({schemaVersion:3,result:'plan',days,question:null,journey});
}
export function response(value,definition=referenceWholeTaskDefinition()){
 const {task,strategy,version,fingerprint}=definition;
 return {identity:{task,strategy,version,fingerprint},raw:{status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]}};
}
