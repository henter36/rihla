// Local replay only. Try read-only previews in traveler order. No approval
// or resubmission here. Never infer a missing time from a duration.
import {flexibleVisit,previewVisit} from '../ui/visit-window.cjs';
import {generalJourney} from '../ui/whole-journey.cjs';
import {pendingTransfer} from '../ui/visit-edit-view.cjs';
import {clock} from '../ui/format.cjs';

function candidatesFor(day,v,viaHotel){
 const times=[];
 for(const offset of [15,-15,5,-5,1,-1]){
  const start=v.start+offset;
  if(start<day.start||start+v.durationMinutes>day.end||start>=1440)continue;
  if(v.openingStart!=null&&start<v.openingStart)continue;
  if(v.openingEnd!=null&&start+v.durationMinutes>v.openingEnd)continue;
  // The local direct-leg comparison cannot evaluate a stop at a hotel.
  // Only the server can decide whether the approach still fits.
  if(viaHotel||!previewVisit(day,v.id,clock(start)).error)times.push(start);
 }
 return times;
}
export function recordedVisits(journey){
 const candidates=[];
 const days=journey.referencePlan.days;
 // Prefer an ordinary interior day so the two original hotel pauses stay intact.
 const order=days.map((_,i)=>i).sort((a,b)=>priority(a)-priority(b));
 function priority(i){
  const day=days[i];
  if(day.legs.length>day.visits.length+1)return 2;
  return i===0||i===days.length-1?1:0;
 }
 for(const index of order){
  const day=journey.referencePlan.days[index];
  const viaHotel=day.legs.length>day.visits.length+1;
  const visits=day.visits.filter(v=>flexibleVisit(day,v.id));
  for(const [position,v] of visits.entries()){
   if(!generalJourney(journey)&&pendingTransfer(day,v.id))continue;
   const starts=candidatesFor(day,v,viaHotel);
   if(starts.length)candidates.push({index,position,id:v.id,starts});
  }
 }
 return candidates;
}
async function chooseTime(page,start){
 const [hour,minute]=clock(start).split(':');
 const group=label=>page.getByRole('radiogroup',{name:'بداية الزيارة: '+label,exact:true});
 await group('الساعة').getByRole('radio',{name:'الساعة '+hour,exact:true}).click();
 const chip={name:'الدقيقة '+minute,exact:true};
 const minutes=group('الدقائق');
 if(await minutes.getByRole('radio',chip).count()){
  await minutes.getByRole('radio',chip).click();
 }else{
  await minutes.getByRole('radio',{name:'دقيقة أخرى',exact:true}).click();
  await group('كل الدقائق').getByRole('radio',chip).click();
 }
}
async function previewTime(page,controls,start){
 await chooseTime(page,start);
 const [response]=await Promise.all([
  page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/reference-visit-edit/preview')),
  controls.click('معاينة التعديل')
 ]);
 if(response.status()===422){
  await page.getByText(/يتعذر اعتماد هذا الوقت|يحتاج الانتقال المرتبط/).first().waitFor();
  return null;
 }
 if(response.status()!==200)throw new Error('Preview unavailable');
 await page.getByText('أوقات التنقل بالتوقيت المحلي',{exact:true}).waitFor();
 return response.json();
}
export async function previewRecordedVisit(page,journey,controls,{allowUnavailable=false}={}){
 for(const visit of recordedVisits(journey)){
  await controls.selectDay(visit.index+1);
  await controls.button('معاينة وقت آخر').nth(visit.position).click();
  for(const start of visit.starts){
   const preview=await previewTime(page,controls,start);
   if(preview)return {...visit,start,preview};
  }
  await controls.click('إغلاق المعاينة');
 }
 if(allowUnavailable)return null;
 throw new Error('No eligible visit');
}
