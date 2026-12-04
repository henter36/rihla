import LocationCapture from './LocationCapture';
import React,{useEffect,useRef,useState} from 'react';
import {ActivityIndicator,StyleSheet,Text,View} from 'react-native';
const {initializeActive,activeWindow,stopRows,changeHistory,toggleSkip,reorder,buildActive,activeApproval}=require('./active-form.cjs');
const {localClock}=require('./trip-presentation.cjs');
const validId=x=>/^[A-Za-z0-9_-]{1,256}$/.test(x);
const reasons={ACTIVE_PROTECTED_APPOINTMENT_MISSED:'فات وقت الموعد المحمي؛ تواصل مع الجهة ولا تغيّر الموعد تلقائيًا.',ACTIVE_PROTECTED_ARRIVAL_CONFLICT:'الوصول المتوقع يتعارض مع الموعد المحمي.',ACTIVE_WINDOW_CONFLICT:'لا تتسع الزيارة داخل نافذتها الزمنية.',ACTIVE_ARRIVAL_OUTSIDE_DAY:'الانتقال يتجاوز نهاية اليوم.'};
export default function ActiveWorkspace({request,base,day,revision,fixture,onSaved,onCancel,controls}){
 const {Btn,Field,Heading,Warning,time,mode}=controls;
 const [template,setTemplate]=useState(null),[form,setForm]=useState(null),[review,setReview]=useState(null),[accepted,setAccepted]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[now,setNow]=useState(Date.now()),[saveAttempted,setSaveAttempted]=useState(false);
 const running=useRef(false);
 useEffect(()=>{const t=setInterval(()=>setNow(Date.now()),5000);return()=>clearInterval(t)},[]);
 async function run(fn){if(running.current)return;running.current=true;setBusy(true);setError('');try{await fn()}catch(e){setError(e.message??'تعذر تنفيذ الطلب')}finally{running.current=false;setBusy(false)}}
 function clear(){setReview(null);setAccepted(false)}
 function update(fn){try{setForm(fn(form));clear();setError('')}catch(e){setError(e.message)}}
 async function load(){
  const t=await request(base+'/active-replan?dayId='+encodeURIComponent(day.id));
  if(t.baseRevision!==revision)throw Error('تغير إصدار الرحلة؛ أعد قراءة الرحلة المحفوظة');
  const f=initializeActive(t,day);setTemplate(t);setForm(f);clear();
 }
 async function preview(){
  clear();
  const raw=buildActive(template,day,form);
  setReview(await request(base+'/active-replan',raw));
 }
 async function approve(){
  const raw=activeApproval(template,review,accepted);
  // If the response is lost, never resend an approval blindly.
  setSaveAttempted(true);
  const r=await request(base+'/active-approve',raw);
  if(r.status!=='active_replan_saved')throw Error('تحقق من الرحلة المحفوظة');
  await onSaved();
 }
 function setStop(k,patch){update(f=>({...f,stops:{...f.stops,[k]:{mode:'walk',placeId:'',confirmed:false,...f.stops[k],...patch}}}))}
 const active=activeWindow(day,now),c=localClock(day.zone,now),locked=busy||saveAttempted||!active;
 return <View style={s.card}><Heading>تأخرت — إعادة تخطيط بقية اليوم</Heading><Text style={s.text}>{day.date} · {day.zone} · الآن {time(c?.minute)}</Text>{fixture&&<Warning>هذه محاكاة فقط. لا يوجد قطار أو حجز حقيقي.</Warning>}{!active&&<Warning>هذا اليوم لم يبدأ أو انتهى أو لا يدعم إعادة التخطيط النشط.</Warning>}{error!==''&&<Warning>{error}</Warning>}{busy&&<ActivityIndicator accessibilityLabel="جار تنفيذ الطلب"/>}
 {saveAttempted?<><Warning>تم طلب الحفظ. تحقق من الرحلة المحفوظة قبل أي محاولة أخرى؛ قد تكون الاستجابة انقطعت بعد الحفظ.</Warning><Btn title="إعادة قراءة الرحلة المحفوظة" disabled={busy} onPress={()=>run(onSaved)}/></>:!template?<Btn title="قراءة حالة اليوم" disabled={locked} onPress={()=>run(load)}/>:form&&<>
 <Heading>الزيارات المكتملة</Heading><Text style={s.text}>أكد ما أنهيته فعلًا بالترتيب. الوقت المخطط ليس دليل حضور.</Text>
 {template.activities.map((a,i)=><View key={a.id} style={s.item}><Text style={s.title}>{time(a.start)} — {a.title}</Text><Text style={s.text}>{a.protected?'موعد محمي · ':''}{i<form.completedCount?'مكتمل بإبلاغ المسافر':form.skipIds.includes(a.id)?'مقترح تجاوزه':'متبقٍ'}</Text>{i===form.completedCount&&!a.completed&&a.start+a.duration<=(c?.minute??-1)&&<Btn title="أؤكد اكتمال هذه الزيارة" disabled={locked} onPress={()=>update(f=>changeHistory(template,f,i+1))}/>}</View>)}
 {form.completedCount>template.completedIds.length&&<Btn title="تراجع عن آخر إبلاغ (قبل الحفظ)" disabled={locked} onPress={()=>update(f=>changeHistory(template,f,f.completedCount-1))}/>}
 <Heading>نقطة انطلاقك الحالية</Heading><Field label="معرّف المكان Place ID الذي تحققت منه" value={form.currentId} disabled={locked} onChangeText={x=>update(f=>({...f,currentId:x,currentFix:null,capturedAt:null}))}/>
 {fixture&&<Btn title="استخدم محطة الاختبار الحالية" disabled={locked} onPress={()=>update(f=>({...f,currentId:'fixture-station',currentFix:null,capturedAt:null}))}/>}
 <LocationCapture purpose="active" fixture={fixture} disabled={locked} Button={Btn} onCapture={fix=>setForm(f=>({...f,currentId:'',currentFix:fix,capturedAt:null}))} onInvalidate={()=>{setForm(f=>f?({...f,currentFix:null,capturedAt:null}):f);clear()}}/>{form.currentFix&&<Text style={s.text}>قراءة {form.currentFix.fixture?'اصطناعية':'من الجهاز'} · دقة مقدرة {form.currentFix.accuracyMeters} متر · صلاحية دقيقتين من الالتقاط</Text>}<Text style={s.text}>يمكنك تحديد محطة يدويًا عند رفض الإذن أو ضعف الدقة. لن تُرسل النقطة إلى مزود المسار إلا بعد تأكيدها وطلب المعاينة؛ لا حفظ أو تتبع.</Text>
 <Btn title={form.capturedAt?'أعد تأكيد نقطة الانطلاق':'أؤكد نقطة الانطلاق الآن'} selected={!!form.capturedAt&&now-Date.parse(form.capturedAt)<=600000} disabled={locked||(!form.currentFix&&!validId(form.currentId))||!!form.currentFix&&now-Date.parse(form.currentFix.capturedAt)>120000} onPress={()=>update(f=>({...f,capturedAt:f.currentFix?f.currentFix.capturedAt:new Date().toISOString()}))}/>
 <Field label="وقت الاستعداد للانطلاق HH:MM بتوقيت الوجهة" value={form.ready} disabled={locked} onChangeText={x=>update(f=>({...f,ready:x}))}/>
 <Heading>الأنشطة المرنة المتبقية</Heading>{template.activities.slice(form.completedCount).filter(a=>!a.protected).map(a=><Btn key={a.id} title={(form.skipIds.includes(a.id)?'أعد إدراج: ':'اقترح تجاوز: ')+a.title} selected={form.skipIds.includes(a.id)} disabled={locked} onPress={()=>update(f=>toggleSkip(template,f,a.id))}/>)}
 <Text style={s.text}>التجاوز هنا اقتراح فقط. لا يُحفظ إلا بعد مراجعة المسار وقبول القائمة صراحة.</Text>
 <Heading>تأكيد المحطات والوسائل</Heading>{stopRows(template,form).map((a,i,rows)=>{const z=form.stops[a.activityId]??{mode:'walk',placeId:'',confirmed:false};return <View key={a.activityId} style={s.item}><Text style={s.title}>{i+1} — {a.title} · {a.label}</Text>{!a.protected&&<View style={s.row}>{i>0&&!rows[i-1].protected&&<Btn title="قدّم الزيارة" disabled={locked} onPress={()=>update(f=>reorder(template,f,a.activityId,-1))}/>}{i+1<rows.length&&!rows[i+1].protected&&<Btn title="أخّر الزيارة" disabled={locked} onPress={()=>update(f=>reorder(template,f,a.activityId,1))}/>}</View>}
 <Field label="Place ID" value={z.placeId} disabled={locked} onChangeText={x=>setStop(a.activityId,{placeId:x,confirmed:false})}/>{fixture&&/^fixture-/.test(a.label)&&<Btn title="استخدم معرف الاختبار" disabled={locked} onPress={()=>setStop(a.activityId,{placeId:a.label,confirmed:false})}/>}
 <Btn title={z.confirmed?'إلغاء التأكيد':'أؤكد مطابقة المكان'} selected={z.confirmed} disabled={locked||!validId(z.placeId)} onPress={()=>setStop(a.activityId,{confirmed:!z.confirmed})}/>
 <View style={s.row}>{['walk','transit'].map(m=><Btn key={m} title={mode(m)} selected={z.mode===m} disabled={locked} onPress={()=>setStop(a.activityId,{mode:m})}/>)}</View></View>})}
 <Btn title="احسب معاينة بقية اليوم" disabled={locked} onPress={()=>run(preview)}/>
 {review&&<View style={s.item}><Heading>{review.canApprove?'معاينة جاهزة للمراجعة':'تعذر تنفيذ البرنامج المقترح'}</Heading><Text style={s.text}>{review.note}</Text>{review.issues?.map((x,i)=><Warning key={i}>{reasons[x.code]??x.code}{x.deadline!==undefined?' · الموعد '+time(x.deadline):''}</Warning>)}
 {review.options?.map(a=><Btn key={a.activityId} title={'جرّب تجاوز: '+a.title+' (يتطلب حسابًا جديدًا)'} disabled={locked} onPress={()=>update(f=>toggleSkip(template,f,a.activityId))}/>)}
 {review.legs?.map((l,i)=><View key={i} style={s.item}><Text style={s.title}>{mode(l.mode)} · {time(l.departure)} ← {time(l.bufferedArrival)}</Text><Text style={s.text}>وصول تقديري {time(l.estimatedArrival)} + هامش {l.bufferMinutes} دقائق</Text>{l.transit?.boardings?.map((b,j)=><Text key={j} style={s.text}>{b.line??'نقل عام'} · {time(b.departureLocal)}–{time(b.arrivalLocal)}</Text>)}</View>)}
 {review.canApprove&&<><Heading>ما سيبقى في الجدول</Heading>{review.history.map(a=><Text key={a.id} style={s.text}>مكتمل · {a.title} · {time(a.start)}</Text>)}{review.remaining.map(a=><Text key={a.id} style={s.text}>{time(a.start)} — {a.title}{a.fixed||a.bookingKey?' · محمي':''}</Text>)}{review.changes.map(x=><Text key={x.activityId} style={s.text}>{x.kind==='skip'?'تجاوز مقترح: '+(template.activities.find(a=>a.id===x.activityId)?.title??x.activityId):'تغيير وقت: '+time(x.from)+' ← '+time(x.to)}</Text>)}{review.skipped.map(a=><Warning key={a.id}>سيُحفظ تجاوز {a.title} في سجل اليوم.</Warning>)}
 <Text style={s.text}>تنتهي المراجعة عند {new Date(review.expiresAt).toLocaleTimeString()} بتوقيت الجهاز أو قبل المغادرة. لا تأكيد للتوفر أو ضمان للوصول.</Text><Btn title={accepted?'إلغاء القبول':'أقبل التغييرات وقائمة التجاوز المعروضة'} selected={accepted} disabled={locked||Date.parse(review.expiresAt)<=now} onPress={()=>setAccepted(x=>!x)}/><Btn title="اعتماد وحفظ اليوم المعدل" disabled={locked||!accepted||Date.parse(review.expiresAt)<=now} onPress={()=>run(approve)}/></>}
 </View>}
 </>}
 <Btn title="الرجوع إلى اليوم دون حفظ" disabled={busy} onPress={onCancel}/></View>
}
const s=StyleSheet.create({card:{backgroundColor:'#fff',borderRadius:14,padding:14,gap:12,borderWidth:1,borderColor:'#dce7e3'},item:{gap:8,paddingVertical:10,borderBottomWidth:1,borderColor:'#e4eee9'},row:{flexDirection:'row-reverse',flexWrap:'wrap',gap:8},text:{fontSize:15,color:'#465f59',textAlign:'right',writingDirection:'rtl'},title:{fontSize:16,fontWeight:'700',color:'#183b35',textAlign:'right',writingDirection:'rtl'}});
