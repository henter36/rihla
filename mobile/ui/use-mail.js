// Smart booking mail (#184) for the shell: connections in Account, arrivals on Trips.
// Kept out of AppShell so the shell stays within the complexity budget.
import {useState} from 'react';
import {Linking} from 'react-native';
const mm=require('./mail-model.cjs');
const om=require('./offline-model.cjs');

export function useMail({source,data,offline,setNote,reload}){
 const [busy,setBusy]=useState(false);
 const [review,setReview]=useState(null);// {id,raw,view}
 const run=(promise,then)=>{
  if(offline){setNote(om.BLOCKED);return}
  setBusy(true);
  promise.then(then).catch(e=>setNote(mm.mailError(e))).finally(()=>setBusy(false));
 };
 const connections=mm.connectionsView(data?.inbox);
 const homeBase=mm.homeBaseView(data?.preferences);
 const tripName=id=>(data?.trips?.trips??[]).find(t=>t.id===id)?.destination??'رحلتك';
 const received=mm.receivedView(data?.inbox,5,tripName);
 return {
  account:connections||homeBase||received?{
   connections,homeBase,received,busy,review:review?.view??null,
   onReview:id=>run(source.get(`/me/booking-inbox/${encodeURIComponent(id)}/review`),r=>setReview({id,raw:r,view:mm.bookingReviewView(r)})),
   onConfirmReview:tripId=>run(source.post(`/me/booking-inbox/${encodeURIComponent(review.id)}/review`,mm.confirmBody(review.raw,tripId)),()=>{setReview(null);setNote('رُبط الحجز بالرحلة.');reload()}),
   onCloseReview:()=>setReview(null),
   // Unlinking needs the current review token; the booking stays in the inbox (#401).
   onUnlink:id=>run(source.get(`/me/booking-inbox/${encodeURIComponent(id)}/review`).then(r=>source.post(`/me/booking-inbox/${encodeURIComponent(id)}/association/unlink`,mm.unlinkBody(r))),()=>{setNote(mm.UNLINKED);reload()}),
   // The provider's consent page opens outside the app; the server finishes the link and the inbox reloads.
   onConnect:p=>run(source.post(`/me/mail-connections/${p}`,{}),r=>{
    if(source.preview){setNote('معاينة: رُبط حساب تجريبي دون صفحة المزوّد.');reload();return}
    setNote('أكمل الموافقة في صفحة المزوّد، ثم ارجع إلى التطبيق.');
    return Linking.openURL(r.authUrl);
   }),
   onDisconnect:p=>run(source.delete(`/me/mail-connections/${p}`),()=>{setNote('فُصل البريد وتوقفت المزامنة.');reload()}),
  }:null,
  arrivals:mm.arrivalsView(data?.inbox),
  formFor:id=>{
   const item=data?.inbox?.items.find(i=>i.id===id);
   return item?.tripSuggestion?mm.formFromSuggestion(item.tripSuggestion):null;
  },
 };
}

export const openExternal=(url,setNote)=>Linking.openURL(url).catch(()=>setNote('تعذر فتح الرابط.'));
