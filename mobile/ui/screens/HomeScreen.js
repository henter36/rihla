// «البداية» (owner, 14 Dec: Codex v28). view: home-model.cjs homeView.
// A null handler hides its control (offline: starting a trip needs the server).
import React,{useState} from 'react';
import {Pressable,ScrollView,StyleSheet,TextInput,View} from 'react-native';
import {Button,Card,Txt} from '../components';
const {color:c,space,size}=require('../tokens.cjs');

function Hero({hero,onStart}){
 const [dest,setDest]=useState('');
 const go=()=>onStart({stage:'request',destination:dest.trim()});
 return <View style={s.hero}>
  <Txt weight="bold" style={s.title} accessibilityRole="header" aria-level={1}>{hero.title}</Txt>
  <Txt style={s.muted}>{hero.text}</Txt>
  {onStart&&<View style={s.ask}>
   <TextInput accessibilityLabel="إلى أين؟" placeholder={hero.field} placeholderTextColor={c.muted} value={dest} onChangeText={setDest} onSubmitEditing={go} returnKeyType="go" maxLength={160} style={s.input}/>
   <Button title={hero.cta} onPress={go}/>
  </View>}
 </View>;
}

function TripCard({card,onAction}){
 return <View style={s.pod}>
  <Txt weight="semibold" style={s.tag}>{card.tag}</Txt>
  <Txt weight="bold" style={s.podTitle} accessibilityRole="header" aria-level={2}>{card.title}</Txt>
  <Txt style={s.muted}>{card.text}</Txt>
  <Button title={card.cta} onPress={()=>onAction(card)}/>
 </View>;
}

function Door({door,onPress}){
 return <Pressable accessibilityRole="button" accessibilityLabel={`${door.title}، ${door.text}`} onPress={onPress} style={s.door}>
  <Txt weight="semibold">{door.title}</Txt><Txt style={s.caption}>{door.text}</Txt>
 </Pressable>;
}

export default function HomeScreen({view,onAction,onStart,onTrips,arrival,onStartFrom,onForward}){
 const booking=arrival&&onStartFrom?()=>onStartFrom(arrival.id):onForward;
 const press={destination:onStart&&(()=>onStart({stage:'request'})),booking};
 return <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
  <Hero hero={view.hero} onStart={onStart}/>
  {view.trip&&<TripCard card={view.trip} onAction={onAction}/>}
  <View style={s.gap}>
   <View style={s.head}><Txt weight="bold" style={s.h2} accessibilityRole="header" aria-level={2}>رحلة جديدة</Txt>
    <Pressable accessibilityRole="button" onPress={onTrips} style={s.link}><Txt style={{color:c.primary}}>كل رحلاتي</Txt></Pressable></View>
   {arrival&&onStartFrom&&<Card style={s.gap}><Txt weight="semibold">{arrival.title}</Txt>{arrival.text?<Txt style={s.caption}>{arrival.text}</Txt>:null}</Card>}
   {view.doors.map(d=>press[d.id]&&<Door key={d.id} door={d} onPress={press[d.id]}/>)}
   <Card style={s.gap}><Txt weight="semibold">قريبًا</Txt><Txt style={s.caption}>{view.soon.map(d=>d.title).join('، ')}</Txt></Card>
  </View>
 </ScrollView>;
}

const s=StyleSheet.create({
 body:{padding:space.lg,gap:space.lg,paddingBottom:120},
 gap:{gap:10},head:{flexDirection:'row-reverse',justifyContent:'space-between',alignItems:'center'},
 title:{fontSize:size.xl+2},h2:{fontSize:size.lg},muted:{color:c.muted,fontSize:size.sm},caption:{color:c.muted,fontSize:size.xs+1},
 hero:{gap:8,padding:space.lg,borderRadius:16,backgroundColor:c.primarySoft},
 ask:{flexDirection:'row-reverse',gap:8,alignItems:'center'},
 input:{flex:1,minHeight:44,borderWidth:1,borderColor:c.border,borderRadius:10,paddingHorizontal:12,textAlign:'right',backgroundColor:c.surface,fontSize:size.md},
 pod:{padding:space.lg,borderRadius:16,backgroundColor:c.surface,borderWidth:1,borderColor:c.border,gap:8},
 tag:{color:c.primary,fontSize:size.sm},podTitle:{fontSize:size.lg},
 door:{minHeight:64,padding:space.md,borderRadius:14,borderWidth:1,borderColor:c.border,backgroundColor:c.surface,gap:2,justifyContent:'center'},
 link:{minHeight:44,justifyContent:'center',paddingHorizontal:4},
});
