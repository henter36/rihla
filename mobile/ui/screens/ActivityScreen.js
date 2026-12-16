// بطاقة النشاط — spec §4.2, issue #71 (read-only; actions open later phases)
import React,{useState} from 'react';
import {Image,ImageBackground,Linking,Pressable,ScrollView,StyleSheet,View} from 'react-native';
import {Banner,Button,Card,StatusPill,Txt} from '../components';
const {color:c,space,size,radius}=require('../tokens.cjs');

function Offer({o,onOpen}){
 return <View style={s.offer}>
  <View style={s.offerTop}>
   <Txt weight="semibold" style={{fontSize:size.md}}>{o.name}</Txt>
   {o.affiliate&&<StatusPill label="رابط شراكة" tone="neutral"/>}
  </View>
  <Txt style={s.muted}>{o.availability}{o.cancellation?` · ${o.cancellation}`:''}{o.rating?` · ${o.rating}`:''}</Txt>
  <View style={s.offerBottom}>
   <Txt weight="semibold">{o.price}</Txt>
   <Button title="افتح لدى الشريك" variant={o.available?'primary':'quiet'} disabled={!o.available} onPress={()=>onOpen(o)} accessibilityHint="يفتح موقع الشريك خارج التطبيق"/>
  </View>
 </View>;
}

function Thumbs({images,onOpen}){
 // At most 6: a wrapping grid reads right-to-left on every platform (a reversed horizontal scroll starts clipped on web).
 return <View style={s.thumbs}>
  {images.map(img=><Pressable key={img.id} accessibilityRole="button" accessibilityHint="يفتح الصورة بحجم كامل مع مصدرها" accessibilityLabel={[img.alt,img.edition].filter(Boolean).join('، ')} onPress={()=>onOpen(img)} style={s.thumbBox}>
   <Image source={{uri:img.thumb}} style={s.thumb} accessibilityIgnoresInvertColors/>
   {img.edition&&<Txt style={s.badge}>{img.edition}</Txt>}
  </Pressable>)}
 </View>;
}

function Viewer({img,onClose}){
 return <View style={s.viewer} accessibilityViewIsModal>
  <Image source={{uri:img.uri}} style={[s.full,{aspectRatio:img.ratio}]} accessibilityLabel={img.alt} resizeMode="contain"/>
  <Txt style={{color:c.onHeader}}>{img.alt}</Txt>
  <Txt style={{color:c.onHeaderMuted,fontSize:size.sm}}>{[img.edition,img.credit].filter(Boolean).join(' · ')}</Txt>
  {!img.downloadable&&<Txt style={{color:c.onHeaderMuted,fontSize:size.xs+1}}>للعرض عند الاتصال فقط؛ لا يُحفظ على جهازك.</Txt>}
  <Button title="إغلاق" variant="outline" onPress={onClose}/>
 </View>;
}

function Album({album,onOpen}){
 return <>
  <Card>
   <Txt weight="bold" style={{fontSize:size.lg}}>{album.title}</Txt>
   {album.countNote&&<Txt style={s.muted}>{album.countNote}</Txt>}
   {album.event.length>0&&<Thumbs images={album.event} onOpen={onOpen}/>}
  </Card>
  {album.place.length>0&&<Card>
   <Txt weight="bold" style={{fontSize:size.lg}}>{album.placeTitle}</Txt>
   <Txt style={s.muted}>{album.placeNote}</Txt>
   <Thumbs images={album.place} onOpen={onOpen}/>
  </Card>}
 </>;
}

// request: «اطلب الحجز عنّي» block (#196); replaces the «لا خيارات حجز» card when present.
export default function ActivityScreen({view,album,request,onBack,onAction,onError,onRemove}){
 const [viewing,setViewing]=useState(null);
 if(viewing)return <Viewer img={viewing} onClose={()=>setViewing(null)}/>;
 const cover=album?.cover;
 const Hero=cover?ImageBackground:View;
 const open=o=>Linking.openURL(o.link).catch(()=>onError?.('تعذر فتح الرابط'));
 return <ScrollView contentContainerStyle={{paddingBottom:120}}>
  <Hero {...(cover?{source:{uri:cover.uri},resizeMode:'cover',accessibilityRole:'image'}:{})} style={cover?s.hero:s.navigation} accessibilityLabel={cover?cover.alt:'لا صورة مرخّصة بعد'}>
   <Pressable accessibilityRole="button" accessibilityLabel="رجوع إلى البرنامج" onPress={onBack} style={s.back}><Txt style={{color:c.onHeader}}>→ البرنامج</Txt></Pressable>
  </Hero>
  <View style={s.body}>
   <View style={{gap:4}}>
    <Txt weight="bold" style={{fontSize:size.xl}} accessibilityRole="header" aria-level={1}>{view.title}</Txt>
    {view.draftWarning&&<Banner tone="warn" text={view.draftWarning}/>}
    {view.place&&<Txt style={s.muted}>{view.place}</Txt>}
    {view.address&&<Txt style={s.muted}>{view.address}</Txt>}
    {view.maps&&<Button variant="outline" title={view.maps.label} accessibilityHint={view.maps.note??'يفتح تطبيق الخرائط على هذا المكان'} onPress={()=>Linking.openURL(view.maps.url).catch(()=>onError?.('تعذر فتح الخرائط'))}/>}
    {view.maps?.note&&<Txt style={s.caption}>{view.maps.note}</Txt>}
    {view.flags.length>0&&<View style={s.row}>{view.flags.map(fl=><StatusPill key={fl} label={fl}/>)}</View>}
   </View>

   <Card>
    <Txt weight="bold" style={{fontSize:size.lg}}>عن النشاط</Txt>
    <Txt style={view.summary?null:s.muted}>{view.summary??view.summaryNote}</Txt>
    {view.summarySource&&<Txt style={s.caption}>{view.summarySource}</Txt>}
   </Card>
   {onRemove&&<Button title="معاينة حذف الزيارة" variant="outline" onPress={onRemove}/>}
   <View style={s.grid}>{view.facts.map(fct=><View key={fct.label} style={s.fact}><Txt style={s.factLabel}>{fct.label}</Txt><Txt weight="semibold" style={{fontSize:size.sm+1}}>{fct.value}</Txt></View>)}</View>

   {album&&<Album album={album} onOpen={setViewing}/>}

   {!(request&&view.booking.state==='none')&&<Card>
    <Txt weight="bold" style={{fontSize:size.lg}}>{view.booking.title}</Txt>
    {view.booking.state==='confirmed'&&<><StatusPill label="مؤكد" tone="success"/>{view.booking.detail!==''&&<Txt style={s.muted}>{view.booking.detail}</Txt>}</>}
    {view.booking.state==='offers'&&<>{view.booking.offers.map(o=><Offer key={o.id} o={o} onOpen={open}/>)}<Txt style={s.caption}>{view.booking.note}</Txt></>}
    {view.booking.state==='none'&&<Txt style={s.muted}>{view.booking.note}</Txt>}
   </Card>}
   {view.booking.state!=='confirmed'&&request}

   <Card>
    <Txt weight="bold" style={{fontSize:size.lg}}>المصادر</Txt>
    {view.sourcesNote&&<Txt style={s.muted}>{view.sourcesNote}</Txt>}
    {view.sources.map(src=><Pressable key={src.id} accessibilityRole="link" onPress={()=>Linking.openURL(src.url).catch(()=>onError?.('تعذر فتح الرابط'))}>
     <Txt style={{color:c.primary,textDecorationLine:'underline'}}>{src.label}</Txt><Txt style={s.caption}>{src.status}{src.at?` · ${src.at}`:''}</Txt></Pressable>)}
   </Card>

   {view.actions.length>0&&<View style={s.actions}>{view.actions.map(a=><Button key={a.id} flex title={a.label} variant={a.id==='remove'?'quiet':'outline'} onPress={()=>onAction?.(a)}/>)}</View>}
   {view.booking.state==='confirmed'&&<Banner tone="info" text="تعديل الحجز المؤكد أو إلغاؤه يتم لدى مزوّده، ثم يُستورد التغيير هنا."/>}
  </View>
 </ScrollView>;
}
const s=StyleSheet.create({
 navigation:{paddingHorizontal:16,paddingTop:12},
 hero:{height:180,backgroundColor:'#B7BFB0',padding:16},
 back:{alignSelf:'flex-end',minHeight:44,paddingHorizontal:12,borderRadius:10,backgroundColor:'rgba(15,61,57,.75)',justifyContent:'center'},
 body:{padding:space.lg,gap:space.md},
 muted:{color:c.muted,fontSize:size.sm},caption:{color:c.muted,fontSize:size.xs+1},
 row:{flexDirection:'row-reverse',flexWrap:'wrap',gap:6},
 grid:{flexDirection:'row-reverse',flexWrap:'wrap',gap:8},
 fact:{width:'48%',flexGrow:1,backgroundColor:c.surface,borderWidth:1,borderColor:c.border,borderRadius:12,padding:10,gap:2},
 factLabel:{color:c.muted,fontSize:12},
 offer:{borderTopWidth:1,borderTopColor:c.divider,paddingTop:10,gap:6},
 offerTop:{flexDirection:'row-reverse',justifyContent:'space-between',alignItems:'center'},
 offerBottom:{flexDirection:'row-reverse',justifyContent:'space-between',alignItems:'center',gap:8},
 actions:{flexDirection:'row-reverse',gap:8},
 thumbs:{flexDirection:'row-reverse',flexWrap:'wrap',gap:8,paddingVertical:4},
 thumbBox:{width:'31%',aspectRatio:4/3,borderRadius:10,overflow:'hidden',backgroundColor:c.bg},
 thumb:{width:'100%',height:'100%'},
 badge:{position:'absolute',bottom:4,right:4,backgroundColor:'rgba(15,61,57,.8)',color:c.onHeader,fontSize:11,paddingHorizontal:6,borderRadius:6},
 viewer:{flex:1,backgroundColor:c.header,padding:space.lg,gap:10,justifyContent:'center'},
 full:{width:'100%',borderRadius:12,backgroundColor:'#000'},
});
