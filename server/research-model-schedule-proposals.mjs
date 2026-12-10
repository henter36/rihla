// V3 planning hints are not source facts. Bind them to surviving local
// candidate IDs, never to a raw model identifier or a rejected candidate.
import {iso} from './research-calendar.mjs';
import {ProviderError} from './providers.mjs';
function validSlot(h,input){
 return h!=null&&iso(h.date)&&h.date>=input.startDate&&h.date<=input.endDate&&Number.isInteger(h.start)&&h.start>=0&&h.start<1440;
}
export function projectScheduleProposals(normalized,activities,input){
 const hints=[];
 for(const row of normalized.candidateTrace){
  if(row.disposition!=='selected_for_review')continue;
  const proposal=activities[row.index]?.scheduleProposal;
  if(validSlot(proposal,input))hints.push({candidateId:row.candidateId,date:proposal.date,start:proposal.start});
 }
 return hints;
}
export function validateScheduleHints(hints,cards,input){
 const ids=new Set(cards.map(c=>c.id)),seen=new Set();
 if(!Array.isArray(hints))throw invalid();
 for(const h of hints){
  if(!validSlot(h,input)||Object.keys(h).length!==3||!ids.has(h.candidateId)||seen.has(h.candidateId))throw invalid();
  seen.add(h.candidateId);
 }
 return hints;
}
function invalid(){return new ProviderError('INVALID_DISCOVERY_CHECKPOINT','اقتراحات التوقيت المحفوظة لا تطابق المرشحات أو تواريخ الرحلة')}
