// «البداية» (owner, 14 Dec: Codex v28). view: home-model.cjs homeView.
// A null handler hides its control (offline: starting a trip needs the server).
import React,{useState} from 'react';
import {Image,Linking,Pressable,ScrollView,StyleSheet,TextInput,View} from 'react-native';
import Svg,{Path} from 'react-native-svg';
import {Button,Card,Txt} from '../components';
const {color:c,space,size}=require('../tokens.cjs');

function Hero({hero,onStart,children}){
 const [dest,setDest]=useState('');
 const go=()=>onStart({stage:'request',destination:dest.trim()});
 return <View style={s.hero}>
  <Image accessible={false} source={require('../assets/barcelona.jpg')} pointerEvents="none" style={s.photo}/>
  <View pointerEvents="none" style={s.shade}/>
  <Txt weight="bold" style={s.title} accessibilityRole="header" aria-level={1}>{hero.title}</Txt>
  <Txt style={s.subtitle}>{hero.text}</Txt>
  {onStart&&<View style={s.ask}>
   <TextInput accessibilityLabel="إلى أين؟" placeholder={hero.field} placeholderTextColor={c.muted} value={dest} onChangeText={setDest} onSubmitEditing={go} returnKeyType="go" maxLength={160} style={s.input}/>
   <Button title={hero.cta} onPress={go}/>
  </View>}
  {children}
 </View>;
}

function TripCard({card,onAction}){
 return <View style={s.pod}>
  <View style={s.detail}><Txt weight="semibold" style={s.tag}>{card.tag}</Txt>
  <Txt weight="bold" style={s.podTitle} accessibilityRole="header" aria-level={2}>{card.title}</Txt>
  <Txt style={s.muted}>{card.text}</Txt></View>
  <Pressable accessibilityRole="button" onPress={()=>onAction(card)} style={s.resume}><Txt weight="semibold" style={s.resumeText}>{card.cta}</Txt></Pressable>
 </View>;
}

const symbols={
 destination:['#086050','#dff3eb','M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0 M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0'],
 booking:['#2f6593','#e4f0fa','M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4z M14 6v2m0 3v2m0 3v2'],
 car:['#8f5717','#fff0ce','M3 11l3-6h12l3 6v7H3z M3 11h18 M6 14h2m8 0h2M5 18v2m14-2v2'],
 wishes:['#a4473b','#fbe7df','M12 21 3 12C-2 5 7 0 12 7c5-7 14-2 9 5Z'],
 budget:['#2f6593','#e4f0fa','M3 7V5l15-2v4 M3 7h18v13H3z M21 11h-5v5h5'],
 words:['#6f528a','#eee9fc','M21 11a9 9 0 0 1-13 8l-6 2 2-6A9 9 0 1 1 21 11Z M8 11h8']
};

function Door({door,onPress}){
 const [ink,bg,path]=symbols[door.id];
 const status=door.ready?'':'، قريبًا';
 return <Pressable accessibilityRole="button" disabled={!onPress} accessibilityState={{disabled:!onPress}}
  accessibilityLabel={door.title+'، '+door.text+status} onPress={onPress} style={s.door}>
  <View style={s.symbolRow}>
   <View style={[s.symbol,{backgroundColor:bg}]}><Svg width={21} height={21} viewBox="0 0 24 24" fill="none" stroke={ink} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round"><Path d={path}/></Svg></View>
   {!door.ready&&<Txt style={s.caption}>قريبًا</Txt>}
  </View>
  <Txt weight="bold" style={s.doorTitle}>{door.title}</Txt><Txt style={s.caption}>{door.text}</Txt>
 </Pressable>;
}

export default function HomeScreen({view,onAction,onStart,onTrips,arrival,onStartFrom,onForward,children}){
 const booking=arrival&&onStartFrom?()=>onStartFrom(arrival.id):onForward;
 const press={destination:onStart&&(()=>onStart({stage:'request'})),booking};
 return <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
  <Hero hero={view.hero} onStart={onStart}>
  {view.trip&&<TripCard card={view.trip} onAction={onAction}/>}
  </Hero>
  <View style={s.gap}>
   <View style={s.head}><Txt weight="bold" style={s.h2} accessibilityRole="header" aria-level={2}>رحلة جديدة</Txt>
    <Pressable accessibilityRole="button" onPress={onTrips} style={s.link}><Txt style={{color:c.primary}}>كل رحلاتي</Txt></Pressable></View>
   {arrival&&onStartFrom&&<Card style={s.gap}><Txt weight="semibold">{arrival.title}</Txt>{arrival.text?<Txt style={s.caption}>{arrival.text}</Txt>:null}{arrival.review&&<Txt style={s.review}>{arrival.review}</Txt>}</Card>}
   <View style={s.grid}>
    {view.doors.map(d=>press[d.id]&&<Door key={d.id} door={d} onPress={press[d.id]}/>)}
    {view.soon.map(d=><Door key={d.id} door={d}/>)}
   </View>
   {children}
   <View style={s.credits}>
    <Txt accessibilityRole="link" style={s.credit} onPress={()=>Linking.openURL('https://commons.wikimedia.org/wiki/File:Evening_light_over_Barcelona.jpg')}>صورة برشلونة · M McBey</Txt>
    <Txt accessibilityRole="link" style={s.credit} onPress={()=>Linking.openURL('https://creativecommons.org/licenses/by/2.0')}>CC BY 2.0</Txt>
   </View>
  </View>
 </ScrollView>;
}

const s=StyleSheet.create({
 body:{padding:space.lg,gap:space.lg,paddingBottom:120},
 gap:{gap:10},head:{flexDirection:'row-reverse',justifyContent:'space-between',alignItems:'center'},
 title:{fontSize:28,color:c.onHeader},subtitle:{fontSize:16,color:c.onHeader},h2:{fontSize:size.lg},muted:{color:c.muted,fontSize:size.sm},caption:{color:c.muted,fontSize:13,lineHeight:20},
 hero:{gap:7,padding:14,borderRadius:22,backgroundColor:'#0b473e',overflow:'hidden'},
 photo:{position:'absolute',top:0,left:0,right:0,bottom:0,width:'100%',height:'100%',resizeMode:'cover'},
 shade:{position:'absolute',top:0,left:0,right:0,bottom:0,backgroundColor:'rgba(0,43,41,0.68)'},
 ask:{flexDirection:'row-reverse',gap:2,alignItems:'center',padding:4,borderRadius:15,backgroundColor:c.surface,marginTop:5},
 input:{flex:1,minWidth:0,minHeight:44,paddingHorizontal:6,textAlign:'right',fontSize:16,color:c.text},
 pod:{padding:10,borderRadius:15,backgroundColor:'#ffffffed',gap:8,marginTop:5,flexDirection:'row-reverse',alignItems:'center',flexWrap:'wrap'},
 detail:{flexGrow:1,flexBasis:122},resume:{minHeight:44,maxWidth:'100%',justifyContent:'center',paddingHorizontal:10,borderRadius:10,backgroundColor:c.primary},
 resumeText:{color:c.onHeader,fontSize:14},tag:{color:c.primary,fontSize:size.sm},podTitle:{fontSize:size.lg},
 grid:{flexDirection:'row-reverse',flexWrap:'wrap',gap:10},
 door:{flexBasis:'46%',flexGrow:1,padding:10,borderRadius:16,borderWidth:1,borderColor:c.border,backgroundColor:c.surface,gap:4},
 symbolRow:{flexDirection:'row-reverse',gap:6,alignItems:'center',justifyContent:'space-between',flexWrap:'wrap'},
 symbol:{width:37,height:37,borderRadius:12,alignItems:'center',justifyContent:'center'},doorTitle:{fontSize:16,color:c.primary},
 review:{color:c.warnFg,backgroundColor:c.warnBg,fontSize:size.sm,padding:8,borderRadius:8},
 credits:{flexDirection:'row-reverse',flexWrap:'wrap',gap:10},credit:{color:c.muted,fontSize:13,lineHeight:44,textDecorationLine:'underline'},
 link:{minHeight:44,justifyContent:'center',paddingHorizontal:4},
});
