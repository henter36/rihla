// Project only schedule IDs, never exception text, appointment IDs or card data.
const activityCode='SELECTED_TRAVEL_ACTIVITY_CONFLICT';
function travelConflicts(findings){
 if(!Array.isArray(findings))return [];
 const ids=new Set();
 for(const item of findings){
  if(item?.code===activityCode&&typeof item.id==='string'&&/^day-[1-9]\d*-entry-[1-9]\d*$/.test(item.id)){
   ids.add(item.id);
  }
 }
 return Array.from(ids,id=>({code:activityCode,id}));
}
module.exports={travelConflicts};
