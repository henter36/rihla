// An isolated child process. SQLite changesets travel only over the test runner's IPC channel.
import {webLab} from './day-edit-web-lab.mjs';

async function boot({snapshot,elapsed,pause,confirmCopy}){
 let session;
 function onReady(db){
  session=db.createSession();
  if(snapshot&&!db.applyChangeset(snapshot))throw new Error('Cannot restore test database');
 }
 const beforeModel=pause?()=>new Promise(resolve=>{
  process.once('disconnect',resolve);
  process.send({type:'reserved'});
 }):undefined;
 // A single-flight test barrier. Never send HTTP success before the parent holds the new copy.
 const onDecision=confirmCopy?()=>new Promise((resolve,reject)=>{
  process.once('message',reply=>{
   if(reply.type==='retained')resolve();
   else reject(new Error('Decision copy not retained'));
  });
  process.send({type:'committed',snapshot:session.changeset()});
 }):undefined;
 const lab=await webLab({after(){}},{onReady,elapsed,beforeModel,onDecision});
 process.on('message',message=>{
  if(message.type==='checkpoint'){
   process.send({type:'snapshot',snapshot:session.changeset(),counts:lab.counts()});
  }
 });
 process.send({type:'ready',base:lab.base,token:lab.token,request:lab.request});
}

if(process.send)process.once('message',boot);
