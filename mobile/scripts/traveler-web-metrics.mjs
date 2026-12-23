// Local measurements only. Count one committed field change or control
// activation, not each letter, focus, scroll or background request.
function measure(recorded){
 let interactions=0,atSubmit=null,atTable=null,started=null,elapsed=null;
 const publish=()=>globalThis.reportTravelerCounts(interactions,atSubmit,atTable,elapsed).catch(()=>{});
 const increment=()=>{interactions++;publish()};
 document.addEventListener('change',event=>{
  if(event.isTrusted&&event.target.matches('input,textarea'))increment();
 },true);
 document.addEventListener('click',event=>{
  if(!event.isTrusted)return;
  const button=event.target.closest('[role="button"],button,[role="radio"],[role="checkbox"],[role="tab"],[role="link"]');
  if(!button||button.getAttribute('aria-disabled')==='true')return;
  const label=button.textContent.trim();
  if(recorded&&started===null&&label==='استرجع الطلب السابق دون بحث جديد')started=performance.now();
  if(label==='اقترح البرنامج'&&started===null){
   started=performance.now();
   atSubmit=interactions+1;
  }
  increment();
 },true);
 // A table can appear in a background tab or be remounted when the
 // traveler returns. Re-observe on foregrounding to get a fresh intersection.
 let target=null;
 function watch(){
  const table=document.querySelector('[data-testid="traveler-program"]');
  if(table===target)return;
  visible.disconnect();
  target=table;
  if(table)visible.observe(table);
 }
 function refocus(){
  if(document.visibilityState!=='visible')return;
  target=null;
  watch();
 }
 const rendered=new MutationObserver(watch);
 const visible=new IntersectionObserver(entries=>{
  if(document.visibilityState!=='visible')return;
  if(!entries.some(e=>e.target===target&&e.target.isConnected&&e.isIntersecting&&e.intersectionRect.height>0))return;
  rendered.disconnect();
  visible.disconnect();
  document.removeEventListener('visibilitychange',refocus);
  atTable=interactions;
  elapsed=started===null?null:Math.round(performance.now()-started);
  publish();
 });
 document.addEventListener('visibilitychange',refocus);
 rendered.observe(document,{childList:true,subtree:true});
}
export async function bindCase(page,base,item,mode){
 const {runId,input,scenario}=item;
 let counts={interactions:0,throughSubmit:null,throughTable:null,firstTableMs:null};
 const allowed=frame=>frame===page.mainFrame()&&frame.url()===base+'/';
 await page.exposeBinding('takeTravelerCase',({frame})=>{
  if(!allowed(frame))throw new Error('Local session required');
  return {runId,input,scenario,mode};
 });
 await page.exposeBinding('reportTravelerCounts',({frame},interactions,throughSubmit,throughTable,firstTableMs)=>{
  if(!allowed(frame)||![interactions,throughSubmit,throughTable,firstTableMs].every(v=>v===null||Number.isSafeInteger(v)&&v>=0))return;
  counts={interactions,throughSubmit,throughTable,firstTableMs};
 });
 await page.addInitScript(measure,mode==='recorded');
 return ()=>({...counts});
}
