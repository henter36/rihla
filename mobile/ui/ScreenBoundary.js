// #21 (iPhone): a render error in a full-screen flow must not close the app. In a release build an
// uncaught render error reaches React Native's exception reporter and aborts (SIGABRT in
// ObjCTurboModule). This boundary keeps the app open, says nothing was sent, and leaves the saved
// request (#320) in place so «استرجعه» still works. It never retries or re-sends anything.
import React from 'react';
import {StyleSheet,View} from 'react-native';
import {Button,Card,Txt} from './components';
const {color:c,space,size}=require('./tokens.cjs');

export const BOUNDARY_TEXT={
 title:'تعذّر عرض هذه الشاشة',
 body:'لم يُرسل أي طلب جديد ولم يُحفظ شيء. إن كان برنامجك قيد الإعداد فتجده في «رحلاتي» تحت «استرجعه».',
 back:'عد إلى رحلاتي',
};

export default class ScreenBoundary extends React.Component{
 constructor(props){super(props);this.state={failed:false}}
 static getDerivedStateFromError(){return {failed:true}}
 componentDidCatch(error){
  // The error itself goes to the log only (no traveler text): the type and the code position.
  this.props.onError?.(error);
 }
 render(){
  if(!this.state.failed)return this.props.children;
  return <View style={s.body}>
   <Card style={s.gap}>
    <Txt weight="bold" style={{fontSize:size.lg}} accessibilityRole="header" aria-level={1}>{BOUNDARY_TEXT.title}</Txt>
    <Txt style={{color:c.muted}}>{BOUNDARY_TEXT.body}</Txt>
   </Card>
   <Button title={BOUNDARY_TEXT.back} onPress={this.props.onBack}/>
  </View>;
 }
}
const s=StyleSheet.create({body:{padding:space.lg,gap:space.lg},gap:{gap:8}});
