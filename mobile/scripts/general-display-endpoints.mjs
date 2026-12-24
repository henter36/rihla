// Bind normalized endpoints by day AND leg identity; ordering is immaterial.
// Preserve the server record and every other field, including null clocks.
export function displayDays(days,rows){
 const invalid=()=>new Error('Incomplete endpoint view');
 if(!Array.isArray(rows))throw invalid();
 const index=new Map();
 for(const row of rows){
  if(!row||![row.dayId,row.legId,row.fromId,row.toId].every(value=>typeof value==='string'&&value.length))throw invalid();
  const key=JSON.stringify([row.dayId,row.legId]);
  if(index.has(key))throw invalid();
  index.set(key,row);
 }
 const result=structuredClone(days);
 for(const day of result){
  for(const leg of day.legs){
   const key=JSON.stringify([day.id,leg.id]),row=index.get(key);
   if(!row)throw invalid();
   index.delete(key);
   leg.fromId=row.fromId;
   leg.toId=row.toId;
  }
 }
 if(index.size)throw invalid();
 return result;
}
