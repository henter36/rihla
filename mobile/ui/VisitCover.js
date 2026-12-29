import LocalPhoto from './LocalPhoto';
import React,{createContext,useContext,useEffect,useReducer,useState} from 'react';
import {Platform,StyleSheet,View} from 'react-native';
import Svg,{Circle,Path} from 'react-native-svg';
import {Txt} from './components';

const {placeArt}=require('./local-art.cjs');
const {cover}=require('./visit-media.cjs');
export const VisitMediaContext=createContext(null);

// Remember failures only while this program is open. Never persist image data.
const FailedPhotos=createContext(null);
export function VisitMediaProvider({value,children}){
 const [failed,setFailed]=useState(()=>new Set());
 const state=React.useMemo(()=>({failed,setFailed}),[failed]);
 return <VisitMediaContext.Provider value={value}>
  <FailedPhotos.Provider value={state}>{children}</FailedPhotos.Provider>
 </VisitMediaContext.Provider>;
}

function EmptyCover({city}){
 return <View testID="visit-no-photo" style={s.empty}>
  <Svg width="100%" height="100%" viewBox="0 0 360 155" preserveAspectRatio="xMidYMid slice" style={StyleSheet.absoluteFill}>
   <Path d="M-15 100L65 60 110 84 256 0M104 155L110 84 205 102 280 49 396 79M155 0L193 87 201 155M280 49L262 155M51 0L65 60 38 155" fill="none" stroke="#245e55" strokeWidth="5"/>
   <Path d="M-4 110Q82 167 150 80T368 20" strokeDasharray="5 7" fill="none" stroke="#79aa98" strokeWidth="2"/>
  </Svg>
  <Svg width={48} height={60} viewBox="156 19 48 60">
   <Path d="M180 75Q148 42 166 30A20 20 0 0 1 194 30Q212 42 180 75Z" fill="#f1c578"/>
   <Circle cx="180" cy="42" r="7" fill="#10453d"/>
  </Svg>
  <Txt weight="bold" style={s.city}>{city}</Txt>
  <Txt style={s.label}>صورة المكان غير متاحة</Txt>
 </View>;
}
export default function VisitCover({media,compact=false}){
 const [local,setLocal]=useState(()=>new Set());
 const {failed,setFailed}=useContext(FailedPhotos)??{failed:local,setFailed:setLocal};
 const {city}=media;
 const [,refresh]=useReducer(n=>n+1,0);
 const photo=cover(useContext(VisitMediaContext),media,Date.now(),failed);
 const expires=photo?.validUntil;
 useEffect(()=>{
  if(!expires)return undefined;
  const timer=setTimeout(refresh,Math.min(2147483647,Math.max(1,Date.parse(expires)-Date.now()+1)));
  return ()=>clearTimeout(timer);
 });
 if(Platform.OS!=='web'||!photo){
  const empty=compact?null:<EmptyCover city={city}/>;
  return media.optionId?empty:<LocalPhoto art={placeArt(media)} label={media.place} fallback={empty}/>;
 }
 return <View>
  <img key={photo.uri} data-testid="visit-photo" style={{width:'100%',height:155,borderRadius:16,objectFit:'cover'}} src={photo.uri}
   alt={media.title} referrerPolicy="no-referrer" onError={()=>{
    setFailed(previous=>previous.has(photo.uri)?previous:new Set(previous).add(photo.uri));
   }}/>
  <Txt style={s.credit}>{photo.credit}</Txt>
 </View>;
}
const s=StyleSheet.create({
 empty:{height:155,borderRadius:16,overflow:'hidden',backgroundColor:'#10453d',alignItems:'center',justifyContent:'flex-end',padding:13},
 city:{color:'#fff',fontSize:17},label:{color:'#e0f0ec',fontSize:13},credit:{fontSize:12,color:'#465a56'}
});
