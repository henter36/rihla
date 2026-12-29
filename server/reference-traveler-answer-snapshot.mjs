// The model response format differs, not the approved traveler request.
// Store the complete trusted V4 baseline *privately* so a recovery key can
// bridge the families without re-creating a past prompt or authorizing spend.
import {isDeepStrictEqual} from 'node:util';
import {createHash} from 'node:crypto';
import {buildTravelerAnswerCandidate} from './reference-traveler-answer-definition.mjs';
import {withModelLibraryKnowledge} from './model-library-task-context.mjs';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const isTravelerAnswerSnapshot=s=>s?.taskIdentity?.strategy==='traveler_answer';

export function travelerAnswerSnapshot(legacy,{libraryIndex}={}){
 const context=JSON.parse(legacy.requestBody.input);
 const knowledge=withModelLibraryKnowledge(context,libraryIndex).libraryKnowledge;
 const candidate=buildTravelerAnswerCandidate(legacy.requestBody,knowledge?.observations);
 return {...legacy,...candidate,legacyRequestBody:structuredClone(legacy.requestBody),legacyTaskIdentity:structuredClone(legacy.taskIdentity)};
}
export function validTravelerAnswerSnapshot(snapshot){
 try{
  const baseline=snapshot.legacyRequestBody,identity=snapshot.legacyTaskIdentity;
  if(identity?.version!==4||identity.task!=='plan_trip'||identity.strategy!=='reference_model'||
   identity.fingerprint!==hash({task:identity.task,strategy:identity.strategy,version:identity.version,instructions:baseline.instructions,format:baseline.text.format}))return false;
  // Hints are part of the exact native wire body, not the V4 baseline or
  // traveler's context. Never consult the library while recovering a receipt.
  const observations=JSON.parse(snapshot.requestBody.input).libraryKnowledge?.observations;
  const candidate=buildTravelerAnswerCandidate(baseline,observations);
  return Object.entries(candidate).every(([key,value])=>isDeepStrictEqual(value,snapshot[key]))&&
   snapshot.requestFingerprint===hash(snapshot.requestBody);
 }catch{return false}
}
