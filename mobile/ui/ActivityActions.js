import React,{useState} from 'react';
import {View} from 'react-native';
import {Button,Txt} from './components';
import {Costs} from './AnswerOptions';
const {copy}=require('./answer-copy.cjs');
const {explain,localText}=require('./traveler-answer.cjs');
const {newWarnings,costChanged}=require('./answer-activities.cjs');
const {color:c}=require('./tokens.cjs');

function Review({controls,renderEntry}){
 const {pending,view,busy,approve,cancel}=controls;
 const {previousEntry,replacementEntry,review,costSummary}=pending.result;
 const name=copy(previousEntry.title).text;
 const warnings=newWarnings(controls.warnings,review.unresolved,pending.command.activityId);
 const counts=new Map();
 return <View testID="activity-review" style={{gap:10,padding:10,backgroundColor:c.warnBg,borderRadius:12}}>
  <Txt weight="bold">{replacementEntry?'البديل المقترح':'حذف '+name+' من هذا اليوم؟'}</Txt>
  {replacementEntry&&renderEntry(replacementEntry)}
  <Txt>ستبقى الانتقالات كما وردت. راجع ارتباطها بالبرنامج بعد التعديل.</Txt>
  {warnings.map(item=>{
   const key=JSON.stringify([item.code,item.id]);
   const count=counts.get(key)??0;
   counts.set(key,count+1);
   return <Txt key={key+count}>{copy(explain(view,item,replacementEntry)).text}</Txt>;
  })}
  {costChanged(view.costSummary,costSummary)&&<Costs view={view} summary={costSummary}/>}
  <Button title={replacementEntry?'اعتمد الاستبدال':'تأكيد حذف الزيارة'} disabled={busy} onPress={approve}/>
  <Button title="إلغاء التعديل" variant="quiet" disabled={busy} onPress={cancel}/>
 </View>;
}
export default function ActivityActions({day,entry,controls,renderEntry}){
 const [menu,setMenu]=useState(null);
 const [expanded,setExpanded]=useState(null);
 const {activityChoices,pending,notice,busy,reviewActivity}=controls;
 const choice=activityChoices?.find(item=>item.activityId===entry.id);
 if(!choice)return null;
 if(pending)return pending.command.activityId===entry.id?<Review controls={controls} renderEntry={renderEntry}/>:null;
 const label=copy(entry.title).text;
 const open=expanded===entry;
 const ideas=day.optionalIdeas.filter(o=>o.kind==='activity'&&choice.optionIds.includes(o.id));
 return <View style={{gap:6}}>
  {notice&&notice.id===entry.id&&<Txt>{notice.text}</Txt>}
  <Button title={(menu===entry?'إغلاق تعديل ':'تعديل ')+label} variant="quiet" disabled={busy}
   onPress={()=>{setMenu(menu===entry?null:entry);setExpanded(null)}}/>
  {menu===entry&&<>
  {!!ideas.length&&<Button title={open?'إخفاء البدائل':'استبدل '+label} variant="outline" disabled={busy} onPress={()=>setExpanded(open?null:entry)}/>}
  {open&&ideas.map(idea=><View key={idea.id}>
   <Txt>{localText(idea.start)||'التوقيت غير محدد'}</Txt>
   <Button title={'عاين '+copy(idea.title).text} variant="quiet" disabled={busy} onPress={()=>reviewActivity(entry.id,idea.id)}/>
  </View>)}
  {choice.canRemove&&<Button title={'احذف '+label} variant="quiet" disabled={busy} onPress={()=>reviewActivity(entry.id)}/>}
  </>}
 </View>;
}
