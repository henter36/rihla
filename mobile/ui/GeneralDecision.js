import React,{useRef,useState} from 'react';
import {Banner,Button,Card,Txt} from './components';
const {concerns,canPromote,promote}=require('./general-readiness.cjs');

const {periodView}=require('./general-entry.cjs');
function heading(state){
 if(state.stage==='conditional')return 'اعتمدت البرنامج للتخطيط فقط. لم يُنفّذ أي حجز.';
 if(!state.canSaveDraft)return 'يمكنك قراءة البرنامج. تعذّر حفظ عناصره بأمان.';
 if(state.stage==='preview')return state.canApprove?'يمكنك حفظ المسودة ومراجعتها قبل الاعتماد.':'يمكنك حفظ المسودة الآن. يلزم استكمال البرنامج قبل اعتماده.';
 return state.canApprove?'مسودة محفوظة. الاعتماد لا ينفّذ حجزًا أو دفعًا.':'مسودة محفوظة تحتاج إلى مراجعة قبل الاعتماد.';
}
export default function GeneralDecision({model,source,onUpdated}){
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState(false);
 const lock=useRef(false);
 const state=model?.decision;
 const period=periodView(model?.journey?.dateProposal);
 if(!state)return null;
 async function approve(){
  if(lock.current)return;
  lock.current=true;
  setBusy(true);
  const next=await promote(source,model).catch(()=>null);
  if(next)onUpdated(next,'اعتُمدت النسخة المعروضة للتخطيط.');
  else setError(true);
  setBusy(false);
 }
 return <Card>
  {period&&<>
   <Txt weight="bold">الفترة المقترحة · {period.label}</Txt>
   <Txt>{period.reason}</Txt>
  </>}
  <Banner tone={state.canApprove?'info':'warn'} text={heading(state)}/>
  {concerns(state,model.journey.referencePlan.days).map(text=><Txt key={text}>{text}</Txt>)}
  {error&&<Banner tone="warn" text="لم نتأكد من الاعتماد. أعد فتح البرنامج من «رحلاتي» للتحقق من النسخة الحالية."/>}
  {source?.generalPreview&&canPromote(model)&&!error&&
   <Button title={busy?'جارٍ التحقق…':'اعتمد البرنامج للتخطيط'} disabled={busy} onPress={approve}/>}
 </Card>;
}
