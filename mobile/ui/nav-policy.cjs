// Main destinations and phase-aware behaviour — spec §5.
const DESTINATIONS=[{id:'trips',label:'رحلاتي'},{id:'now',label:'الآن'},{id:'account',label:'حسابي'}];
const PHASES=['none','planning','before','during','after'];
const phaseOf=trip=>trip&&PHASES.includes(trip.phase)?trip.phase:'none';
// Count/order never change; only the landing destination, badges and the live dot do.
function initialDestination(phase,override){
 if(override&&DESTINATIONS.some(d=>d.id===override))return override;
 return phase==='during'?'now':'trips';
}
function badgeLabel(count){
 if(!Number.isInteger(count)||count<=0)return null;
 return count>9?'+9':String(count);
}
const isLive=phase=>phase==='during';
const showsAssistant=dest=>dest!=='account';
// The trip that drives the shell: an active trip first, then the soonest upcoming, then a draft, then the latest past trip.
function focusTrip(trips){
 const list=Array.isArray(trips)?trips:[];
 const by=p=>list.filter(t=>t.phase===p);
 const soonest=a=>[...a].sort((x,y)=>String(x.startDate??'9999').localeCompare(String(y.startDate??'9999')))[0];
 const latest=a=>[...a].sort((x,y)=>String(y.endDate??'').localeCompare(String(x.endDate??'')))[0];
 return by('during')[0]??soonest(by('before'))??by('planning')[0]??latest(by('after'))??null;
}
module.exports={DESTINATIONS,PHASES,phaseOf,initialDestination,badgeLabel,isLive,showsAssistant,focusTrip};
