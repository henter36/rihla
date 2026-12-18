import React from 'react';
import {StyleSheet,View} from 'react-native';
import {Button} from './components';
const {neighbors}=require('./program-days.cjs');

export default function DayNavigation({chips,onSelect}){
 const {previous,next}=neighbors(chips);
 if(!previous&&!next)return null;
 return <View style={s.row}>
  {previous&&<Button title="اليوم السابق" variant="quiet" onPress={()=>onSelect(previous)}/>}
  {next&&<Button title="اليوم التالي" variant="outline" onPress={()=>onSelect(next)}/>}
 </View>;
}
const s=StyleSheet.create({
 row:{flexDirection:'row-reverse',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap',gap:4},
});
