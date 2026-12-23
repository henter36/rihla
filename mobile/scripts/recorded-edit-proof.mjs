// Build the expected revision before clicking save. Never copy a clock from
// the GET being checked. Do not put itinerary text or fingerprints in failures.
import {isDeepStrictEqual as same} from 'node:util';
import {reviewedChange} from '../ui/visit-readback.cjs';
import {visitReview} from '../ui/visit-edit-view.cjs';
import {clock} from '../ui/format.cjs';

const normalize=text=>text.replace(/[\u2066-\u2069]/gu,'').replace(/\s+/gu,' ').trim();
export function recordedExpectation(before,choice,screen){
 const {index,id,start,preview}=choice;
 const day=before.journey.referencePlan.days[index];
 const command={tripId:before.id,baseRevision:before.revision,activityId:id,proposedStart:start};
 const expected=reviewedChange(before,command,preview);
 if(!expected||preview.impact.dayId!==day?.id)throw new Error('Unexpected visit preview');
 const {transfers,protectedTimes}=visitReview(day,id,preview.impact);
 const lines=[
  'من '+clock(preview.impact.previousStart)+' إلى '+clock(start)+'، وتنتهي الزيارة '+clock(preview.impact.proposedEnd)+'.',
  'أوقات التنقل بالتوقيت المحلي',
  ...transfers.flatMap(row=>[row.label,row.previous,row.current]),
  ...protectedTimes.map(row=>row.text)
 ];
 const visible=normalize(screen);
 let cursor=0;
 for(const line of lines.filter(Boolean)){
  const text=normalize(line);
  const at=visible.indexOf(text,cursor);
  if(at<0)throw new Error('Incomplete visit preview on screen');
  cursor=at+text.length;
 }
 return expected;
}
export function matchesRecordedEdit(expected,approval,after){
 if(!after)return false;
 return same(expected.approval,approval)&&expected.tripId===after.id&&
  expected.revision===after.revision&&same(expected.journey,after.journey);
}
