const {changeStart}=require('./destination-choice.cjs');
function chooseDate(when,field,date){
 if(field==='end'&&(!when.start||date>=when.start))return {change:{end:date},next:null};
 const change=field==='start'?changeStart(date,when.end):{start:date,end:null};
 return {change,next:'end'};
}
function rangeMark(when,date){
 if(!when)return null;
 if(date===when.start||date===when.end)return 'edge';
 return when.start<date&&date<when.end?'inside':null;
}
module.exports={chooseDate,rangeMark};
