import React,{useState} from 'react';
import {Image,StyleSheet,View} from 'react-native';
import Svg,{Circle,Path} from 'react-native-svg';
import {Txt} from './components';

function EmptyCover({city}){
 return <View testID="visit-no-photo" style={s.empty}>
  <Svg width="100%" height="100%" viewBox="0 0 360 155" preserveAspectRatio="xMidYMid slice" style={StyleSheet.absoluteFill}>
   <Path d="M-15 100L65 60 110 84 256 0M104 155L110 84 205 102 280 49 396 79M155 0L193 87 201 155M280 49L262 155M51 0L65 60 38 155" fill="none" stroke="#245e55" strokeWidth="5"/>
   <Path d="M-4 110Q82 167 150 80T368 20" strokeDasharray="5 7" fill="none" stroke="#79aa98" strokeWidth="2"/>
   <Path d="M180 75Q148 42 166 30A20 20 0 0 1 194 30Q212 42 180 75Z" fill="#f1c578"/>
   <Circle cx="180" cy="42" r="7" fill="#10453d"/>
  </Svg>
  <Txt weight="bold" style={s.city}>{city}</Txt>
  <Txt style={s.label}>صورة المكان غير متاحة</Txt>
 </View>;
}
export default function VisitCover({media}){
 const [failed,setFailed]=useState(null);
 const {photo,city}=media;
 if(!photo||failed===photo.uri)return <EmptyCover city={city}/>;
 return <View>
  <Image testID="visit-photo" style={s.cover} source={{uri:photo.uri}} accessibilityLabel={photo.alt} resizeMode="cover" onError={()=>setFailed(photo.uri)}/>
  <Txt style={s.credit}>{photo.credit}</Txt>
 </View>;
}
const s=StyleSheet.create({
 cover:{width:'100%',height:155,borderRadius:16,backgroundColor:'#10453d'},
 empty:{height:155,borderRadius:16,overflow:'hidden',backgroundColor:'#10453d',alignItems:'center',justifyContent:'flex-end',padding:13},
 city:{color:'#fff',fontSize:17},label:{color:'#e0f0ec',fontSize:13},credit:{fontSize:12,color:'#465a56'}
});
