// Isolated test child. Only the disk experiment shares a temporary file across restarts.
import {diskLab} from './day-edit-disk-lab.mjs';
import {webLab} from './day-edit-web-lab.mjs';

async function boot({snapshot,elapsed,pause,confirmCopy,diskPath}){
 const disk=diskPath?diskLab(diskPath):null;
 let session;
 function onReady(db){
  if(disk)return disk.restore(db);
  session=db.createSession();
  if(snapshot&&!db.applyChangeset(snapshot))throw new Error('Cannot restore test database');
 }
 function beforeModel(){
  disk?.retain();
  if(!pause)return;
  return new Promise(resolve=>{
   process.once('disconnect',resolve);
   process.send({type:'reserved'});
  });
 }
 // A single-flight test barrier. Never send HTTP success before the parent holds the new copy.
 const onDecision=confirmCopy?()=>new Promise((resolve,reject)=>{
  process.once('message',reply=>{
   if(reply.type==='retained')resolve();
   else reject(new Error('Decision copy not retained'));
  });
  process.send({type:'committed',snapshot:session.changeset()});
 }):undefined;
 const lab=await webLab({after(){}},{onReady,elapsed,beforeModel,onDecision,disk});
 process.on('message',message=>{
  if(message.type==='counts'){
   process.send({type:'counts',counts:lab.counts()});
  }
  if(message.type==='checkpoint'){
   process.send({type:'snapshot',snapshot:session.changeset(),counts:lab.counts()});
  }
 });
 process.send({type:'ready',base:lab.base,token:lab.token,request:lab.request});
}

if(process.send)process.once('message',boot);
