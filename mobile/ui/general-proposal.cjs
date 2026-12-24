// Only a fresh traveler gesture can initiate a write. Recovery never calls run.
async function propose(session,input){
 const preview=await session.preview(input);
 if(preview.status==='needs_contract'&&!preview.locked)return preview;
 if(preview.status!=='preview'||preview.locked!==false||!preview.binding||preview.contractGaps?.length!==0)
  throw new Error('Invalid preview');
 try{return await session.run(input,preview.binding)}
 catch(error){
  if(!error.unverifiedReceipt)throw error;
  return session.recover();
 }
}
async function proposalState(session,input,action,ready){
 if(action==='read')return session.recover();
 try{
  if(action==='resume')return await session.resume(ready);
  return await propose(session,input);
 }catch{
  return session.recover();
 }
}
module.exports={propose,proposalState};
