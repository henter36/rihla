// The model response format differs, not the approved traveler request.
// Store the complete trusted V4 baseline *privately* so a recovery key can
// bridge the families without re-creating a past prompt or authorizing spend.
import {isDeepStrictEqual} from 'node:util';
import {createHash} from 'node:crypto';
import {buildTravelerAnswerCandidate} from './reference-traveler-answer-definition.mjs';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const isTravelerAnswerSnapshot=s=>s?.taskIdentity?.strategy==='traveler_answer';

export function travelerAnswerSnapshot(legacy){
 const candidate=buildTravelerAnswerCandidate(legacy.requestBody);
 return {...legacy,...candidate,legacyRequestBody:structuredClone(legacy.requestBody),legacyTaskIdentity:structuredClone(legacy.taskIdentity)};
}
export function validTravelerAnswerSnapshot(snapshot){
 try{
  const baseline=snapshot.legacyRequestBody,identity=snapshot.legacyTaskIdentity;
  if(identity?.version!==4||identity.task!=='plan_trip'||identity.strategy!=='reference_model'||
   identity.fingerprint!==hash({task:identity.task,strategy:identity.strategy,version:identity.version,instructions:baseline.instructions,format:baseline.text.format}))return false;
  const candidate=buildTravelerAnswerCandidate(baseline);
  return Object.entries(candidate).every(([key,value])=>isDeepStrictEqual(value,snapshot[key]))&&
   snapshot.requestFingerprint===hash(snapshot.requestBody);
 }catch{return false}
}
