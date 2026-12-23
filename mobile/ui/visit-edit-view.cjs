// Use the saved day for ordering and the verified server preview for times.
// Do not assign a departure to a transfer with only a duration.
const {clock}=require('./format.cjs');
const {legWindow}=require('./whole-journey.cjs');

function pendingTransfer(day,id){
  return day.legs.some(leg=>(leg.fromId===id||leg.toId===id)&&
    (leg.departAt===null||leg.arriveAt===null));
}
function transferLine(day,change,label){
  const was=legWindow(change.before,day);
  return change.changed
    ?{label,previous:'قبل التعديل · '+was,current:'بعد التعديل · '+legWindow(change.after,day)}
    :{label,previous:null,current:'دون تغيير · '+was};
}
function visitReview(day,id,impact){
  const transfers=day.legs.filter(leg=>leg.toId===id||leg.fromId===id).map(leg=>{
    const change=impact.legs.find(row=>row.id===leg.id);
    const label=leg.toId===id?'الانتقال إلى الزيارة':'الانتقال بعدها';
    return {id:leg.id,...transferLine(day,change,label)};
  });
  const protectedTimes=day.visits.filter(v=>v.kind==='protected').map(v=>{
    const start=clock(v.start),end=clock(v.start+v.durationMinutes);
    return {id:v.id,text:'يبقى موعد '+(v.place?.name||v.title)+' ثابتًا من ⁦'+start+'⁩ إلى ⁦'+end+'⁩.'};
  });
  return {transfers,protectedTimes};
}
module.exports={pendingTransfer,visitReview};
