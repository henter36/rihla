// Main destinations and phase-aware behaviour. Owner, 14 Dec: the Codex bar (v22, kept in v28, the latest approved version) —
// البداية · رحلاتي · المساعد · استكشف · الآن — with «حسابي» moved under «المزيد».
const DESTINATIONS=[{id:'home',label:'البداية'},{id:'trips',label:'رحلاتي'},{id:'assistant',label:'المساعد'},{id:'explore',label:'استكشف'},{id:'now',label:'الآن'}];
const MORE=[{id:'account',label:'حسابي'}];
const known=id=>DESTINATIONS.some(d=>d.id===id)||MORE.some(d=>d.id===id);
const PHASES=['none','planning','before','during','after'];
const phaseOf=trip=>trip&&PHASES.includes(trip.phase)?trip.phase:'none';
// Count/order never change; only the landing destination, badges and the live dot do.
function initialDestination(phase,override){
 if(override&&known(override))return override;
 return phase==='during'?'now':'home';
}
function badgeLabel(count){
 if(!Number.isInteger(count)||count<=0)return null;
 return count>9?'+9':String(count);
}
const isLive=phase=>phase==='during';
const showsAssistant=dest=>dest!=='account'&&dest!=='assistant';
// The trip that drives the shell: an active trip first, then the soonest upcoming, then a draft, then the latest past trip.
function focusTrip(trips){
 const list=Array.isArray(trips)?trips:[];
 const by=p=>list.filter(t=>t.phase===p);
 const soonest=a=>[...a].sort((x,y)=>String(x.startDate??'9999').localeCompare(String(y.startDate??'9999')))[0];
 const latest=a=>[...a].sort((x,y)=>String(y.endDate??'').localeCompare(String(x.endDate??'')))[0];
 return by('during')[0]??soonest(by('before'))??by('planning')[0]??latest(by('after'))??null;
}
module.exports={DESTINATIONS,MORE,PHASES,phaseOf,initialDestination,badgeLabel,isLive,showsAssistant,focusTrip};
