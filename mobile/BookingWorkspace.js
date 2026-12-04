import React,{useState} from 'react';
import {Text,View,StyleSheet} from 'react-native';
const {TYPES,newBooking,existingBooking,matchingVisits,bookingRequest,bookingAcceptance}=require('./booking-form.cjs');
export default function BookingWorkspace({model,dayId,request,busy,run,controls,onSaved,fixture,fixtureBookingChanges}){
 const {Btn,Field,Heading,Warning,time}=controls;
 const [form,setForm]=useState(null),[preview,setPreview]=useState(null);
 const enabled=!fixture||fixtureBookingChanges===true;
 function start(f){setForm(f);setPreview(null)}
 function update(k,v){setForm(f=>({...f,[k]:v,...(k==='linkActivityId'?{}:{linkActivityId:null})}));setPreview(null)}
 const base='/trips/'+encodeURIComponent(model.id);
 async function inspect(){setPreview(null);setPreview(await request(base+'/booking-preview',bookingRequest(model,form)))}
 async function accept(){const result=await request(base+'/booking-accept',bookingAcceptance(model,preview));setForm(null);setPreview(null);await onSaved(result)}
 function show(v){if(!v)return 'لا يوجد موعد في الجدول';const d=model.days.find(d=>d.id===v.dayId);return (d?.date??v.dayId)+' · '+time(v.start)+'–'+time(v.start+v.duration)+' · '+v.title+' · '+v.place}
 return <View style={s.card}><Heading>الحجوزات المرتبطة بالرحلة</Heading><Text style={s.small}>سجل محلي لتأكيدات أبلغ بها المسافر. لا ينفذ حجزًا أو تعديلًا أو إلغاء لدى المزود. الخدمات الحالية ضمن يوم واحد.</Text>
 {!enabled&&<Warning>الاختبار الافتراضي للعرض فقط؛ شغّل سيناريو الحجوزات الاصطناعي المخصص لاختبار الإدخال.</Warning>}
 {enabled&&<Btn title="تسجيل تأكيد خدمة" disabled={busy} onPress={()=>start(newBooking(dayId))}/>}
 {!model.bookings?.length&&<Text style={s.small}>لا حجوزات مسجلة.</Text>}
 {model.bookings?.map(b=><View key={b.id} style={s.visit}><Text style={s.title}>{b.provider??'مزود غير محدد'} · {b.reference??'مرجع غير محدد'}</Text>{b.services.map(v=>{const d=model.days.find(d=>d.id===v.dayId),a=d?.items.find(i=>i.activityId===v.activityId);return <View key={v.id} style={s.visit}><Text style={s.title}>{a?.title??v.serviceRef??'خدمة'}</Text><Text style={s.small}>{TYPES[v.serviceType]??'تأكيد سابق'} · {v.serviceRef??'مرجع خدمة غير مسجل'}</Text><Text style={s.small}>{v.status==='cancelled_reported'?'إلغاء مسجل بإبلاغ المسافر':d?d.date+' · '+time(a?.start)+' · '+(a?.place??''):'موعد غير محدد'}</Text>{v.sourceRef&&<Text style={s.small}>مرجع المصدر: {v.sourceRef}</Text>}{enabled&&v.status==='imported_confirmation'&&v.serviceRef&&a&&!a.completed&&!d.activeResume&&<View style={s.row}><Btn title="تسجيل تعديل" disabled={busy} onPress={()=>run(()=>start(existingBooking(model,b,v,'update')))}/><Btn title="تسجيل إلغاء وارد" disabled={busy} onPress={()=>run(()=>start(existingBooking(model,b,v,'cancel')))}/></View>}</View>})}</View>)}
 {form&&enabled&&<View style={s.card}><Heading>{form.action==='cancel'?'تسجيل إلغاء أبلغه المزود':form.action==='update'?'تسجيل تعديل التأكيد':'تأكيد خدمة جديدة'}</Heading>
 {['provider','reference','serviceRef'].map((k,i)=><Field key={k} label={['اسم المزود','رقم التأكيد','مرجع الخدمة المستقل'][i]} value={form[k]} disabled={busy||form.action!=='add'} onChangeText={v=>update(k,v)}/>)}
 {form.action==='add'&&<View style={s.row}>{Object.entries(TYPES).map(([k,v])=><Btn key={k} title={v} selected={form.serviceType===k} disabled={busy} onPress={()=>update('serviceType',k)}/>)}</View>}
 <Field label="مرجع رسالة أو وثيقة التأكيد (لا تلصق محتواها)" value={form.sourceRef} disabled={busy} onChangeText={v=>update('sourceRef',v)}/>
 {form.action!=='cancel'&&<><Text style={s.title}>يوم الخدمة والتوقيت المحلي</Text><View style={s.row}>{model.days.map(d=><Btn key={d.id} title={d.date} selected={form.dayId===d.id} disabled={busy} onPress={()=>update('dayId',d.id)}/>)}</View>{[['title','اسم الخدمة'],['place','المكان أو المحطة'],['start','البداية HH:MM'],['duration','المدة بالدقائق']].map(([k,label])=><Field key={k} label={label} value={form[k]} disabled={busy} onChangeText={v=>update(k,v)}/>)}{matchingVisits(model,form).length>0&&<><Warning>يوجد نشاط مطابق؛ اختره لتثبيت معرّفه بدل إنشاء نسخة.</Warning>{matchingVisits(model,form).map(a=><Btn key={a.activityId} title={a.title+' · '+time(a.start)+' · '+a.activityId} selected={form.linkActivityId===a.activityId} disabled={busy} onPress={()=>update('linkActivityId',a.activityId)}/>)}</>}</>}
 <Btn title="معاينة أثر التأكيد" disabled={busy} onPress={()=>run(inspect)}/>
 {preview&&<View style={s.visit}><Heading>{preview.status==='booking_duplicate'?'التأكيد مسجل سابقًا':preview.canAccept?'التغيير المقترح':'تعارض يمنع التسجيل'}</Heading>{preview.status!=='booking_duplicate'&&<><Text style={s.title}>قبل: {show(preview.before)}</Text><Text style={s.title}>بعد: {show(preview.after)}</Text>{preview.issues?.map((i,n)=><Warning key={n}>{i.message??i.code}</Warning>)}<Warning>التسجيل لا يغيّر الحجز لدى المزود. بعد القبول يلزم مراجعة المسارات.</Warning>{preview.canAccept&&<Btn title="أوافق على تسجيل التغيير محليًا" disabled={busy} onPress={()=>run(accept)}/>}</>}</View>}
 <Btn title="إغلاق المعاينة دون حفظ" disabled={busy} onPress={()=>{setForm(null);setPreview(null)}}/>
 </View>}
 <Text style={s.small}>سجل التغييرات: {model.bookingHistory?.length??0}</Text>{model.bookingHistory?.slice().reverse().map(h=><View key={h.signature} style={s.visit}><Text style={s.small}>{h.recordedAt} · {h.status==='cancelled'?'إلغاء مبلغ عنه':'تأكيد مبلغ عنه'} · {TYPES[h.serviceType]}</Text><Text style={s.small}>{h.sourceRef}</Text></View>)}
 </View>
}
const s=StyleSheet.create({card:{backgroundColor:'#fff',borderRadius:14,padding:14,gap:10,borderWidth:1,borderColor:'#dce7e3'},visit:{paddingVertical:10,gap:6,borderBottomWidth:1,borderColor:'#eef2f1'},title:{fontSize:16,fontWeight:'700',color:'#183b35',textAlign:'right',writingDirection:'rtl'},small:{fontSize:14,color:'#465f59',textAlign:'right',writingDirection:'rtl'},row:{flexDirection:'row-reverse',flexWrap:'wrap',gap:8}});
