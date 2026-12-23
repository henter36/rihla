// Only the signed-in case supplies the required window and the destination
// zone. The review contains a direction and an instant, never display text.
const {fullDate}=require('./format.cjs');
const directions=[['arrival','الوصول'],['departure','المغادرة']];
function instant(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d\.\d{3}Z$/.test(value))return null;
 const time=Date.parse(value);
 return Number.isFinite(time)&&new Date(time).toISOString()===value?time:null;
}
function localLabel(time,zone){
 if(typeof zone!=='string'||!zone)return null;
 try{
  const format=new Intl.DateTimeFormat('en-GB',{timeZone:zone,hourCycle:'h23',
   year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  const parts=format.formatToParts(new Date(time));
  const {year,month,day,hour,minute,second}=Object.fromEntries(parts.map(p=>[p.type,p.value]));
  let clock=hour+':'+minute;
  if(second!=='00'||time%1000!==0)clock+=':'+second;
  if(time%1000!==0)clock+='.'+String(time%1000).padStart(3,'0');
  return fullDate(year+'-'+month+'-'+day)+' الساعة ⁦'+clock+'⁩';
 }catch{return null}
}
function describe(entry,window,zone,title){
 const at=instant(entry.at);
 const start=Date.parse(window?.earliest),end=Date.parse(window?.latest);
 if(at===null||!Number.isFinite(start)||!Number.isFinite(end)||start>end)return null;
 if(at>=start&&at<=end)return null;
 const proposed=localLabel(at,zone);
 if(!proposed)return null;
 const date=fullDate(window.earliest.slice(0,10));
 const from=window.earliest.slice(11,16),to=window.latest.slice(11,16);
 const required=start===end?'الساعة ⁦'+from+'⁩':'بين ⁦'+from+'⁩ و⁦'+to+'⁩';
 return 'موعد '+title+' المقترح يوم '+proposed+'، والمطلوب يوم '+date+' '+required+' بالتوقيت المحلي.';
}
function travelTimeReview(review,item){
 const entries=review?.travelTimeConflicts;
 if(!Array.isArray(entries)||!item?.scenario||entries.length>directions.length)return [];
 const lines=[];
 for(const [kind,title] of directions){
  const matches=entries.filter(entry=>entry?.kind===kind);
  if(matches.length!==1)continue;
  const message=describe(matches[0],item.scenario[kind],item.input?.planning?.zone,title);
  if(message)lines.push(message);
 }
 return lines;
}
module.exports={travelTimeReview};
