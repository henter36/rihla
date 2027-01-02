// Smart booking mail (#184) for the shell: connections in Account, arrivals on Trips.
// Kept out of AppShell so the shell stays within the complexity budget.
import {useRef,useState} from 'react';
import {Linking} from 'react-native';
const mm=require('./mail-model.cjs');
const om=require('./offline-model.cjs');
const rg=require('./run-guard.cjs');
const {withBookingRefresh}=require('./booking-refresh.cjs');

export function useMail({source,data,offline,setNote,reload}){
 const [busy,setBusy]=useState(false);
 const [review,setReview]=useState(null);// {id,raw,view}
 // start is a function, called only after the offline check and when nothing else is running,
 // so a blocked or overlapping action sends no request at all (#422 review).
 const runner=useRef(null);
 runner.current??=rg.createRunner();
 const run=(start,then)=>runner.current({offline,onBlocked:()=>setNote(om.BLOCKED),onBusy:setBusy,onError:e=>setNote(mm.mailError(e))},start,then);
 const runBooking=(start,then)=>run(()=>withBookingRefresh(start,()=>setReview(null),reload),then);
 const connections=mm.connectionsView(data?.inbox);
 const homeBase=mm.homeBaseView(data?.preferences);
 const tripName=id=>(data?.trips?.trips??[]).find(t=>t.id===id)?.destination??'رحلتك';
 const received=mm.receivedView(data?.inbox,5,tripName);
 return {
  account:connections||homeBase||received?{
   connections,homeBase,received,busy,review:review?.view??null,
   onReview:id=>runBooking(()=>source.get(`/me/booking-inbox/${encodeURIComponent(id)}/review`),r=>setReview({id,raw:r,view:mm.bookingReviewView(r)})),
   onConfirmReview:tripId=>runBooking(()=>source.post(`/me/booking-inbox/${encodeURIComponent(review.id)}/review`,mm.confirmBody(review.raw,tripId)),()=>{setReview(null);setNote('رُبط الحجز بالرحلة.');reload()}),
   onCloseReview:()=>setReview(null),
   // Unlinking reads the association's own token (not the review, which refuses cancelled or
   // incomplete bookings); the booking stays in the inbox (#401, #422 review).
   onUnlink:id=>runBooking(()=>source.get(`/me/booking-inbox/${encodeURIComponent(id)}/association`).then(r=>source.post(`/me/booking-inbox/${encodeURIComponent(id)}/association/unlink`,mm.unlinkBody(r))),()=>{setNote(mm.UNLINKED);reload()}),
   // The provider's consent page opens outside the app; the server finishes the link and the inbox reloads.
   onConnect:p=>run(()=>source.post(`/me/mail-connections/${p}`,{}),r=>{
    if(source.preview){setNote('معاينة: رُبط حساب تجريبي دون صفحة المزوّد.');reload();return}
    setNote('أكمل الموافقة في صفحة المزوّد، ثم ارجع إلى التطبيق.');
    return Linking.openURL(r.authUrl);
   }),
   onDisconnect:p=>run(()=>source.delete(`/me/mail-connections/${p}`),()=>{setNote('فُصل البريد وتوقفت المزامنة.');reload()}),
  }:null,
  arrivals:mm.arrivalsView(data?.inbox),
  formFor:id=>{
   const item=data?.inbox?.items.find(i=>i.id===id);
   return mm.bookingForm(item);
  },
 };
}

export const openExternal=(url,setNote)=>Linking.openURL(url).catch(()=>setNote('تعذر فتح الرابط.'));
