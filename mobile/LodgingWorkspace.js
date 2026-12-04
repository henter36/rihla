import React,{useState} from 'react';
import {View,Text,StyleSheet} from 'react-native';
const {lodgingForm,splitStay,mergeStay,lodgingRequest,lodgingAcceptance}=require('./lodging-form.cjs');
export default function LodgingWorkspace({model,request,busy,run,controls,onSaved}){
 const {Btn,Field,Heading,Warning,time}=controls;
 const [stays,setStays]=useState(()=>lodgingForm(model)),[preview,setPreview]=useState(null);
 const base='/trips/'+encodeURIComponent(model.id);
 function change(i,k,v){setStays(xs=>xs.map((s,j)=>i===j?{...s,[k]:v}:s));setPreview(null)}
 function split(i,date){setStays(xs=>splitStay(model,xs,i,date));setPreview(null)}
 async function inspect(){setPreview(null);setPreview(await request(base+'/lodging-preview',lodgingRequest(model,stays)))}
 async function accept(){await request(base+'/lodging-accept',lodgingAcceptance(model,preview));setPreview(null);await onSaved()}
 return <View style={s.card}><Heading>الإقامة ومبيت الليالي</Heading><Text style={s.text}>خطة مبيت محلية وليست تأكيد حجز. حدد مكان كل ليلة. نقاط الانطلاق والوصول الأولى والأخيرة تبقى كما هي.</Text>
 {model.days.length<2?<Warning>لا توجد ليالٍ داخل هذه الرحلة.</Warning>:<>
 {stays.map((v,i)=><View key={v.id} style={s.card}><Text style={s.title}>الإقامة {i+1} · {v.checkInDate} إلى {v.checkOutDate}</Text><Text style={s.text}>{(Date.parse(v.checkOutDate)-Date.parse(v.checkInDate))/86400000} ليلة</Text>{[['name','اسم السكن'],['place','موقع السكن وعنوانه العام'],['checkInTime','وقت دخول مخطط HH:MM (اختياري)'],['checkOutTime','وقت خروج مخطط HH:MM (اختياري)']].map(([k,label])=><Field key={k} label={label} value={v[k]} disabled={busy} onChangeText={x=>change(i,k,x)}/>)}<Text style={s.text}>تغيير السكن في:</Text><View style={s.row}>{model.days.filter(d=>d.date>v.checkInDate&&d.date<v.checkOutDate).map(d=><Btn key={d.id} title={d.date} disabled={busy} onPress={()=>split(i,d.date)}/>)}</View>{i<stays.length-1&&<Btn title="دمج الإقامة التالية مع هذه الإقامة" disabled={busy} onPress={()=>{setStays(xs=>mergeStay(xs,i));setPreview(null)}}/>}</View>)}
 <Text style={s.text}>مدة تسجيل الدخول أو الخروج المخطط 15 دقيقة، ولا تثبت ساعات عمل الفندق. لا يُسجل النشاط إلا عند تحديد وقت اختياري صراحة.</Text><Btn title="معاينة خطة المبيت" disabled={busy} onPress={()=>run(inspect)}/>
 {preview&&<View style={s.card}><Heading>{preview.status==='lodging_unchanged'?'الخطة مطابقة للمحفوظة':preview.canAccept?'معاينة تغيير المبيت':'تعارض في خطة المبيت'}</Heading>{preview.days?.map(d=><View key={d.dayId} style={s.visit}><Text style={s.title}>{d.date}</Text><Text style={s.text}>انطلاق: {d.beforeStart} ← {d.afterStart}</Text><Text style={s.text}>وصول: {d.beforeEnd} ← {d.afterEnd}</Text>{d.slots.map(x=><Text key={x.title+':'+x.start} style={s.text}>{time(x.start)}–{time(x.start+x.duration)} · {x.title}</Text>)}</View>)}{preview.issues?.map((i,n)=><Warning key={n}>{i.message??i.code}</Warning>)}{preview.canAccept&&<><Warning>بعد تسجيل الخطة يلزم إعادة مراجعة المسارات. لن يتغير حجز لدى الفندق.</Warning><Btn title="أوافق على تسجيل خطة المبيت" disabled={busy} onPress={()=>run(accept)}/></>}<Btn title="إلغاء المعاينة" disabled={busy} onPress={()=>setPreview(null)}/></View>}
 </>}
 </View>
}
const s=StyleSheet.create({card:{backgroundColor:'#fff',borderRadius:14,padding:14,gap:10,borderWidth:1,borderColor:'#dce7e3'},visit:{gap:6,paddingVertical:8,borderBottomWidth:1,borderColor:'#eef2f1'},title:{fontSize:16,fontWeight:'700',textAlign:'right',color:'#183b35'},text:{fontSize:14,textAlign:'right',color:'#465f59'},row:{flexDirection:'row-reverse',flexWrap:'wrap',gap:8}});
