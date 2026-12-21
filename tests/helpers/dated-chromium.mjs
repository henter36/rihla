// Browser protocol over private child pipes. No debugging socket, persistent
// profile, command-line credential or token in the test web export.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {join} from 'node:path';
import {StringDecoder} from 'node:string_decoder';

function protocol(child){
 let next=0,buffer='';
 const decoder=new StringDecoder('utf8'),pending=new Map();
 child.stdio[4].on('data',chunk=>{
  const messages=(buffer+decoder.write(chunk)).split('\0');
  buffer=messages.pop();
  for(const text of messages){
   const packet=JSON.parse(text);
   const task=pending.get(packet.id);
   if(!task){continue}
   pending.delete(packet.id);
   clearTimeout(task.timer);
   if(packet.error){task.reject(new Error(task.method+' failed'))}
   else{task.resolve(packet.result)}
  }
 });
 return (method,params={},sessionId)=>new Promise((resolve,reject)=>{
  const id=++next;
  const timer=setTimeout(()=>{
   pending.delete(id);
   reject(new Error(method+' timed out'));
  },15000);
  pending.set(id,{method,resolve,reject,timer});
  child.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
 });
}
export async function browserCheck(executable,dir,base,run){
 const args=['--headless=new','--remote-debugging-pipe','--disable-dev-shm-usage',
  '--disable-background-networking','--disable-extensions','--no-first-run',
  '--no-default-browser-check','--no-proxy-server','--user-data-dir='+join(dir,'profile')];
 if(process.getuid?.()===0||process.env.GITHUB_ACTIONS==='true'){args.push('--no-sandbox')}
 const child=spawn(executable,args,{stdio:['ignore','ignore','ignore','pipe','pipe']});
 const exit=once(child,'exit');
 const send=protocol(child);
 try{
  const {targetId}=await send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
  async function evaluate(expression){
   const reply=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId);
   if(reply.exceptionDetails){throw new Error('Dated web client failed')}
   return reply.result.value;
  }
  async function open(){
   await evaluate('delete globalThis.createApiSource');
   await send('Page.navigate',{url:base+'/'},sessionId);
   for(let i=0;i<100;i++){
    await new Promise(resolve=>setTimeout(resolve,50));
    if(await evaluate("typeof globalThis.createApiSource==='function'")){return}
   }
   throw new Error('Dated web client unavailable');
  }
  await run(open,evaluate);
 }finally{
  child.kill('SIGTERM');
  await exit;
 }
}
