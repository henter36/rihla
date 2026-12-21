// Dedicated local operator review build. No traveler routes or persistent session.
import React,{useEffect,useRef,useState} from 'react';
import {Platform,SafeAreaView,ScrollView,StyleSheet,TextInput,View} from 'react-native';
import {useFonts,IBMPlexSansArabic_400Regular,IBMPlexSansArabic_500Medium,IBMPlexSansArabic_600SemiBold,IBMPlexSansArabic_700Bold} from '@expo-google-fonts/ibm-plex-sans-arabic';
import {Banner,Button,Card,Txt} from './components';
import ReferencePlan from './ReferencePlan';
const {color:c,font,size}=require('./tokens.cjs');
const {localOrigin,readReview,reviewErrorMessage}=require('./whole-pilot-review-client.cjs');

function DiagnosticList({title,items}){
 if(!items.length)return null;
 return <Card style={s.gap}>
  <Txt weight="bold" accessibilityRole="header">{title}</Txt>
  {items.map(item=><Txt key={item.key}>{item.day===null?'':`اليوم ${item.day} · `}{item.text}</Txt>)}
 </Card>;
}
function DayAudit({day}){
 return <Card style={s.gap}>
  <Txt weight="bold" accessibilityRole="header">اليوم {day.number}</Txt>
  <Txt>مدعاة: {day.claimed} · معروضة في الإسقاط: {day.projected}</Txt>
  <Txt>مستبعدة: {day.excluded} · وصلات إسقاط بلا تطابق: {day.unmatched}</Txt>
  {day.legs.map(leg=><View key={leg.number} style={s.leg}>
   <Txt weight="semibold">الوصلة {leg.number} · {leg.retained?'باقية في الإسقاط':'مستبعدة'}</Txt>
   {leg.reason&&<Txt style={{color:c.warnFg}}>{leg.reason}</Txt>}
   {leg.diagnostics.map(note=><Txt key={note.key}>{note.text}</Txt>)}
  </View>)}
 </Card>;
}
function ReviewResult({result}){
 return <>
  <Banner tone="warn" text={result.notice}/>
  <Card style={s.gap}>
   <Txt weight="bold" accessibilityRole="header">نتيجة Sol-02 المسجّلة</Txt>
   <Txt>{result.synthetic?'مصدر اصطناعي — ناقل اختبار':'ناقل المزود بحسب السجل — لم يُتحقق من التنفيذ مستقلاً'}</Txt>
   <Txt>النموذج المسجّل: {result.recordedModel}</Txt>
   <Txt>النموذج المبلّغ عنه: {result.reportedModel}</Txt>
   <Txt>{result.searchObserved?'رصد البحث بحسب السجل، وليس تحققًا حيًا جديدًا':'لا رصد للبحث في السجل'}</Txt>
   <Txt>الحكم التاريخي: يحتاج مراجعة.</Txt>
   <Txt>{result.changed?'الحكم الحالي: مرشح مشروط بحسب الفحص، لا يصبح قابلاً للحفظ.':'الحكم الحالي: يحتاج مراجعة.'}</Txt>
   <Txt weight="semibold">{result.mismatch?'الفحص الحالي لا يطابق السجل بالكامل':'نتائج المقارنة المبلّغ عنها مطابقة للسجل'}</Txt>
   <Txt>{result.comparisons.map(item=>item.label+' '+(item.matches?'مطابق':'مختلف')).join(' · ')}</Txt>
   <Txt>لا تحقق مستقل من تنفيذ المزود بعد. لا بحث جديد أو حجز أو حفظ.</Txt>
  </Card>
  <DiagnosticList title="ملاحظات الفحص الحالي" items={result.issues}/>
  <DiagnosticList title="عناصر غير محسومة" items={result.pending}/>
  <Txt weight="bold" style={s.heading} accessibilityRole="header">تدقيق انتقالات الأيام</Txt>
  {result.audit.length===0&&<Txt>لا تفاصيل لتدقيق الوصلات في الاستجابة.</Txt>}
  {result.audit.map(day=><DayAudit key={day.number} day={day}/>)}
  {result.program?<View style={s.gap}>
   <Txt weight="bold" style={s.heading} accessibilityRole="header">البرنامج المرشح — عرض فقط</Txt>
   <Banner tone="warn" text="لا تُعد الوصلات المستبعدة جزءًا من هذا العرض. التفاصيل تحتاج مراجعة؛ لا اعتماد أو حفظ."/>
   <ReferencePlan view={result.program.view} journey={result.program.journey} reviewOnly/>
  </View>:<Banner text={result.structured?'تعذّر عرض المرشح في الواجهة؛ بقي التشخيص فقط.':'النتيجة لا تحمل مرشحًا مطابقًا للعرض؛ التشخيص فقط.'}/>}
 </>;
}

function ReviewForm({origin}){
 const [code,setCode]=useState(''),[result,setResult]=useState(null);
 const [errorText,setErrorText]=useState(''),[busy,setBusy]=useState(false);
 const request=useRef(null);
 useEffect(()=>()=>request.current?.abort(),[]);
 async function read(){
  if(request.current||!code)return;
  const controller=new AbortController();
  request.current=controller;
  const timeout=setTimeout(()=>controller.abort(),15000);
  setBusy(true);setErrorText('');setResult(null);setCode('');
  try{
   const data=await readReview({origin,token:code,signal:controller.signal});
   if(!controller.signal.aborted)setResult(data);
   else setErrorText(reviewErrorMessage(null,true));
  }catch(error){setErrorText(reviewErrorMessage(error,controller.signal.aborted))}
  finally{clearTimeout(timeout);request.current=null;setBusy(false)}
 }
 function closeReview(){setResult(null);setErrorText('');setCode('')}
 return <>
  <Card style={s.gap}>
   <Txt>أدخل رمز الجلسة المؤقت في هذه النسخة المحلية فقط. لن يُحفظ الرمز، ولا يُقرأ السجل تلقائيًا.</Txt>
   <TextInput value={code} onChangeText={setCode} style={s.input} secureTextEntry autoCapitalize="none" autoCorrect={false}
    autoComplete="off" textContentType="none" accessibilityLabel="رمز جلسة المراجعة" placeholder="رمز جلسة المراجعة" editable={!busy}/>
   <Button title={busy?'جارٍ قراءة السجل…':'اقرأ نتيجة Sol-02 السابقة'} disabled={busy||!code} onPress={read}/>
   {result&&<Button title="أغلق المراجعة" variant="quiet" disabled={busy} onPress={closeReview}/>}
  </Card>
  {errorText&&<Banner tone="danger" text={errorText}/>}
  {result&&<ReviewResult result={result}/>}
 </>;
}

export default function WholePilotReviewSession(){
 const [fontsLoaded]=useFonts({IBMPlexSansArabic_400Regular,IBMPlexSansArabic_500Medium,IBMPlexSansArabic_600SemiBold,IBMPlexSansArabic_700Bold});
 const origin=Platform.OS==='web'?globalThis.location?.origin:null;
 const trusted=localOrigin(origin);
 return <SafeAreaView style={s.safe}>
  <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.page}>
   <Txt weight="bold" style={s.logo}>رِحلة</Txt>
   <Txt weight="bold" style={s.heading} accessibilityRole="header">مراجعة نتيجة المعايرة السابقة</Txt>
   <Banner text="بيئة المشغّل المعزولة · قراءة فقط · لا حفظ أو إعادة إعداد"/>
   {!trusted&&<Banner tone="danger" text="هذه النسخة تعمل فقط من أصل ويب محلي موثوق (127.0.0.1). لا اتصال بالخادم."/>}
   {trusted&&!fontsLoaded&&<Txt>جارٍ تحميل الواجهة…</Txt>}
   {trusted&&fontsLoaded&&<ReviewForm origin={origin}/>}
  </ScrollView>
 </SafeAreaView>;
}
const s=StyleSheet.create({
 safe:{flex:1,backgroundColor:c.bg},page:{gap:12,padding:16,paddingBottom:40,width:'100%',maxWidth:860,alignSelf:'center'},
 logo:{fontSize:size.xxl,color:c.primary},heading:{fontSize:size.xl},gap:{gap:8},
 input:{minHeight:48,borderWidth:1,borderColor:c.border,borderRadius:10,padding:12,textAlign:'right',fontFamily:font.regular,color:c.text},
 leg:{gap:4,borderTopWidth:1,borderColor:c.border,paddingTop:8},
});
