// «البداية» (owner, 14 Dec: Codex v28, the latest approved version): «وين ودّك تروح؟» with a
// destination field, the trip that drives the shell (nav.focusTrip), and «رحلة جديدة» with the six
// v28 doors. Local outings («قريب منك») are approved as design only, after travel, so not shown.
// Pure, so it is tested alone.
const f=require('./format.cjs');

// The v28 doors, in its order. ready: the door works today; the others are named as coming.
const DOORS=[
 {id:'destination',title:'لديّ وجهة',text:'مدينة أو أكثر، والتواريخ اختيارية',ready:true},
 {id:'booking',title:'لديّ حجوزات',text:'أكمل ما ينقص حول مواعيدك',ready:true},
 {id:'car',title:'معي سيارة',text:'قيادة ومبيت بين المدن',ready:false},
 {id:'wishes',title:'عندي رغبات',text:'رتّب الأماكن التي اخترتها',ready:false},
 {id:'budget',title:'حسب ميزانيتي',text:'قارن الوجهات خلال مدتك',ready:false},
 {id:'words',title:'أصف رحلتي',text:'ابدأ بكلماتك مع المساعد',ready:false},
];
const HERO={title:'وين ودّك تروح؟',text:'من وجهة واحدة إلى رحلة بين مدن.',field:'مدينة أو أكثر',cta:'ابدأ'};

const SOON_DAYS={0:'السفر اليوم',1:'السفر غدًا'};
const until=n=>SOON_DAYS[n]??`السفر ${f.inDays(n)}`;
const dates=t=>t.startDate?f.dateRange(t.startDate,t.endDate):'التواريخ لم تُحدد بعد';

// The card for the focus trip, or null. focus: a trip from /me/trips; today: 'YYYY-MM-DD'.
function tripCard(focus,today){
 if(!focus)return null;
 const base={tripId:focus.id,title:focus.destination??'رحلة بلا وجهة بعد',text:dates(focus)};
 if(focus.readiness==='draft'){return {...base,tag:'مسودة · فيها انتقال غير متحقق',cta:'افتح المسودة',action:'program'}}
 if(focus.phase==='planning')return {...base,tag:'مسودة',cta:'استكمل البرنامج',action:'program'};
 if(focus.phase==='during')return {...base,tag:'الرحلة جارية',cta:'تابع في «الآن»',action:'now'};
 if(focus.phase==='after')return {...base,tag:'رحلة سابقة',cta:'عرض الرحلة',action:'program'};
 const n=f.daysBetween(today,focus.startDate);
 return {...base,tag:Number.isInteger(n)&&n>=0?until(n):'رحلة قادمة',cta:'عرض البرنامج',action:'program'};
}

// flexible: saved flexible plans (unified-fixture-client savedList); shown only when no dated trip leads.
function flexibleCard(flexible){
 const t=flexible?.[0];
 return t?{tripId:t.id,title:t.title,text:t.suggested??'التواريخ لم تُحدد بعد',tag:t.suggested?'تواريخ مقترحة':'خطة مرنة',cta:'افتح الخطة',action:'flexible'}:null;
}
function homeView({focus,today,flexible=[]}){
 return {hero:HERO,trip:tripCard(focus,today)??flexibleCard(flexible),doors:DOORS.filter(d=>d.ready),soon:DOORS.filter(d=>!d.ready)};
}
module.exports={homeView,tripCard,DOORS,HERO};
