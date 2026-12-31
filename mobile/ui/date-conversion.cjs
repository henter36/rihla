// Only the opaque attempt token leaves the authenticated loopback host.
// On a broken write response read the operation, never repeat the POST.
const path='/general/dates/';
async function readDates(source,token){
 return source.get(path+encodeURIComponent(token));
}
async function write(source,action,token){
 try{return await source.post(path+action,{token})}
 catch(error){
  if(!error.unverifiedReceipt)throw error;
  return readDates(source,token);
 }
}
async function resumeDates(source,token){
 const state=await readDates(source,token);
 return state.status==='locked'?write(source,'run',token):state;
}
async function compareDates(source,model,range,remember){
 const {token}=await source.post(path+'prepare',{tripId:model.id,baseRevision:model.revision,startDate:range.start,endDate:range.end});
 if(!token)throw new Error('Missing date preview');
 remember(token);
 const locked=await write(source,'lock',token);
 if(locked.status==='locked')return write(source,'run',token);
 return locked;
}
const acceptDates=(source,token)=>write(source,'approve',token);
// Projected rows have no server IDs. Preserve repeated text without using list positions.
function comparisonRows(items){
 const seen=new Map();
 return items.map(item=>{
  const identity=JSON.stringify(item);
  const occurrence=(seen.get(identity)??0)+1;
  seen.set(identity,occurrence);
  return {key:identity+'#'+occurrence,item};
 });
}
module.exports={compareDates,acceptDates,resumeDates,comparisonRows};
