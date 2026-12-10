// Minimum context for an experimental model to organize the whole trip.
// Availability is derived from normalized, owner-scoped inputs. No personal
// title, booking identity, private base, coordinates, or provider data.
import {generationReserves} from './itinerary-planner.mjs';
export function modelPlanningAvailability(input){
 const {reserve,gap}=generationReserves(input.preferences);
 return input.days.map(day=>{
  const intervals=[],end=day.end-reserve;
  let cursor=day.start+reserve;
  for(const activity of day.activities){
   const until=Math.min(end,activity.start-gap);
   if(cursor<until)intervals.push({start:cursor,end:until});
   cursor=Math.max(cursor,activity.start+activity.duration+gap);
  }
  if(cursor<end)intervals.push({start:cursor,end});
  return {date:day.date,intervals};
 });
}
