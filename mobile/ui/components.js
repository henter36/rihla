// Shared UI components — docs/ux/RIHLA_UX_REDESIGN_v2_ar.md §3 and §5.5.
// RTL convention used across mobile/: rows use 'row-reverse', text aligns right.
import React from 'react';
import {Pressable,ScrollView,StyleSheet,Switch,Text,View} from 'react-native';
import Svg,{Circle,Path,Rect} from 'react-native-svg';
import fmt from './format.cjs';
const {color:c,font,size,radius,space,touch}=require('./tokens.cjs');
const {DESTINATIONS}=require('./nav-policy.cjs');

const ICONS={
 trips:<><Path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><Rect x="3" y="7" width="18" height="13" rx="2"/><Path d="M3 13h18"/></>,
 now:<Path d="M3 11l18-8-8 18-2-8z"/>,
 account:<><Circle cx="12" cy="8" r="4"/><Path d="M4 21a8 8 0 0 1 16 0"/></>,
 home:<><Path d="M3 11l9-7 9 7"/><Path d="M5 10v10h14V10"/><Path d="M10 20v-6h4v6"/></>,
 explore:<><Circle cx="12" cy="12" r="9"/><Path d="M15.5 8.5l-2 5-5 2 2-5z"/></>,
 more:<><Rect x="4" y="4" width="6" height="6" rx="1"/><Rect x="14" y="4" width="6" height="6" rx="1"/><Rect x="4" y="14" width="6" height="6" rx="1"/><Rect x="14" y="14" width="6" height="6" rx="1"/></>,
 assistant:<Path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>,
 mail:<><Rect x="3" y="5" width="18" height="14" rx="2"/><Path d="M3 7l9 6 9-6"/></>,
 ticket:<Path d="M4 9V6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v3a3 3 0 0 0 0 6v3a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-3a3 3 0 0 0 0-6z"/>,
 meal:<Path d="M4 3v8a3 3 0 0 0 3 3v7M7 3v5M10 3v8M17 21V3c-2 1-3 4-3 7h3"/>,
 check:<Path d="M5 12l5 5 9-10"/>,
 route:<><Circle cx="6" cy="18" r="2"/><Circle cx="18" cy="6" r="2"/><Path d="M8 18h6a4 4 0 0 0 0-8h-4a4 4 0 0 1 0-8h6"/></>,
 alert:<><Path d="M12 3l10 18H2z"/><Path d="M12 10v5M12 18h.01"/></>,
};
export function Icon({name,tint=c.text,size:sz=22}){
 return <Svg width={sz} height={sz} viewBox="0 0 24 24" fill="none" stroke={tint} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">{ICONS[name]}</Svg>;
}

export function Txt({style,weight='regular',children,...rest}){
 return <Text {...rest} style={[s.txt,{fontFamily:font[weight]},style]}>{children}</Text>;
}

export function Button({title,onPress,variant='primary',disabled=false,flex=false,accessibilityHint}){
 const v=variant==='primary'?s.btnPrimary:variant==='outline'?s.btnOutline:s.btnQuiet;
 const t=variant==='primary'?{color:c.onHeader}:variant==='outline'?{color:c.primary}:{color:c.text};
 return <Pressable accessibilityRole="button" accessibilityState={{disabled}} accessibilityHint={accessibilityHint} disabled={disabled} onPress={onPress}
  style={({pressed})=>[s.btn,v,flex&&{flex:1},pressed&&variant==='primary'&&{backgroundColor:c.primaryPressed},disabled&&{opacity:.45}]}>
  <Txt weight="semibold" style={[s.btnText,t]}>{title}</Txt></Pressable>;
}

export const Card=({children,style})=><View style={[s.card,style]}>{children}</View>;

export function SectionHeader({title,count}){
 return <View style={s.sectionHeader}><Txt weight="bold" style={s.sectionTitle} accessibilityRole="header" aria-level={2}>{title}</Txt>{count!=null&&<Txt style={s.muted}>{count}</Txt>}</View>;
}

export function StageProgress({stages}){
 return <View style={s.stages} accessibilityLabel={'مراحل الرحلة: '+stages.map(x=>`${x.label} ${x.caption}`).join('، ')}>
  {stages.map(x=><View key={x.id} style={s.stage}>
   <View style={s.track}><View style={[s.fill,{width:`${Math.round(x.progress*100)}%`}]}/></View>
   <Txt weight={x.state==='current'?'bold':'semibold'} style={[s.stageLabel,x.state==='done'&&{color:c.primary},x.state==='todo'&&{color:c.muted}]}>{x.label}{x.state==='done'?' ✓':''}</Txt>
   <Txt style={s.caption}>{x.caption}</Txt>
  </View>)}
 </View>;
}

const TONE={primary:[c.primarySoft,c.primary,'mail'],warn:[c.warnBg,c.warnFg,'ticket'],neutral:[c.bg,c.muted,'meal'],danger:[c.dangerBg,c.dangerFg,'alert']};
const KIND_ICON={review_route:'route',resolve_conflict:'alert'};
export function ActionRow({item,onPress}){
 const [bg,fg,toneIcon]=TONE[item.tone]??TONE.neutral;const icon=KIND_ICON[item.kind]??toneIcon;
 return <View style={s.actionRow}>
  <View style={[s.actionIcon,{backgroundColor:bg}]}><Icon name={icon} tint={fg} size={20}/></View>
  <View style={{flex:1,minWidth:0}}><Txt weight="semibold" style={s.rowTitle}>{item.title}</Txt>{item.detail&&<Txt style={s.rowSub}>{item.detail}</Txt>}</View>
  {onPress&&<Button title={item.cta} variant={item.tone==='primary'?'primary':'outline'} onPress={()=>onPress(item)}/>}
 </View>;
}

export function ListRow({label,value,onPress,hint}){
 return <Pressable accessibilityRole={onPress?'button':undefined} onPress={onPress} style={s.listRow}>
  <View style={{flexShrink:1}}><Txt style={s.listLabel}>{label}</Txt>{hint&&<Txt style={s.caption}>{hint}</Txt>}</View>
  {value!=null&&<Txt style={s.listValue}>{value}</Txt>}
 </Pressable>;
}

export function ToggleRow({label,hint,value,onValueChange}){
 return <View style={s.listRow}>
  <View style={{flexShrink:1}}><Txt style={s.listLabel}>{label}</Txt>{hint&&<Txt style={s.caption}>{hint}</Txt>}</View>
  <Switch accessibilityLabel={label} value={value} onValueChange={onValueChange} trackColor={{true:c.primary,false:c.border}} thumbColor="#FFFFFF"/>
 </View>;
}

export function Banner({text,tone='warn'}){
 const [bg,fg]=tone==='danger'?[c.dangerBg,c.dangerFg]:tone==='info'?[c.primarySoft,c.primary]:[c.warnBg,c.warnFg];
 return <View accessibilityRole="alert" style={[s.banner,{backgroundColor:bg}]}><Txt style={{color:fg,fontSize:size.sm}}>{text}</Txt></View>;
}

export function StatusPill({label,tone='neutral'}){
 const [bg,fg]=tone==='success'?[c.successBg,c.successFg]:tone==='warn'?[c.warnBg,c.warnFg]:tone==='danger'?[c.dangerBg,c.dangerFg]:[c.bg,c.muted];
 return <View style={[s.pill,{backgroundColor:bg}]}><Txt weight="semibold" style={{color:fg,fontSize:12}}>{label}</Txt></View>;
}

export function DayChips({chips,onSelect}){
 const strip=React.useRef(null);
 const width=React.useRef(0);
 const positions=React.useRef(new Map());
 const selected=chips.find(ch=>ch.selected)?.id;
 const reveal=React.useCallback(()=>{
  const box=positions.current.get(selected);
  if(box&&width.current)strip.current?.scrollTo({x:Math.max(0,box.x+(box.width-width.current)/2),animated:false});
 },[selected]);
 React.useEffect(reveal,[reveal]);
 return <ScrollView ref={strip} horizontal onLayout={e=>{width.current=e.nativeEvent.layout.width;reveal()}} showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips} accessibilityRole="tablist">
  {chips.map(ch=><Pressable key={ch.id} onLayout={e=>{positions.current.set(ch.id,e.nativeEvent.layout);if(ch.selected)reveal()}} accessibilityRole="tab" aria-selected={ch.selected} accessibilityState={{selected:ch.selected}} accessibilityLabel={`${ch.label} ${ch.sub??''}${ch.isToday?'، اليوم':''}`}
   onPress={()=>onSelect(ch.id)} style={[s.chip,ch.selected&&s.chipOn]}>
   <Txt weight="semibold" style={[s.chipLabel,ch.selected&&{color:c.onAccent}]}>{ch.label}</Txt>
   {ch.sub&&<Txt style={[s.chipSub,ch.selected&&{color:c.onAccent}]}>{ch.sub}</Txt>}
  </Pressable>)}
 </ScrollView>;
}

export function VisitCard({item,onPress}){
 return <Pressable testID="schedule-visit" accessibilityRole="button" onPress={()=>onPress?.(item)} style={s.visit}>
  <View style={{flex:1,gap:4,minWidth:0}}>
   <View style={s.visitTop}>
    <Txt style={{color:c.muted,fontSize:13}}>{item.time}</Txt>
    {item.booking&&<StatusPill label={item.booking.label} tone={item.booking.tone}/>}
   </View>
   <Txt weight="bold" style={{fontSize:17}}>{item.title}</Txt>
   <Txt style={{color:c.muted,fontSize:13}}>{[item.place!==item.title?item.place:null,item.length].filter(Boolean).join(' · ')}</Txt>
   {(item.flags.length>0||item.booking?.detail)&&<View style={s.flags}>{item.flags.map(fl=><StatusPill key={fl} label={fl}/>)}{item.booking?.detail&&<Txt style={{color:c.muted,fontSize:12}}>{item.booking.detail}</Txt>}</View>}
  </View>
 </Pressable>;
}

export function LegRow({item}){
 return <View testID={item.main?"schedule-main":"schedule-leg"} style={s.leg} accessibilityLabel={`انتقال ${item.mode}${item.from&&item.to?" من "+item.from+" إلى "+item.to:""}${item.window?'، '+item.window:''}${item.status?'، '+item.status:''}${item.stop?'، '+item.stop:''}`}>
  <View style={s.legLine}/>
  <View style={{flex:1,gap:2}}>
   {item.window&&item.from&&item.to&&<Txt style={{fontSize:13,color:c.text}}>من {item.from} إلى {item.to}</Txt>}
   <Txt style={{fontSize:13,color:c.text}}>{item.mode}{item.minutes!=null?` · ${fmt.minutes(item.minutes)}`:''}{item.window?` · ${item.window}`:''}</Txt>
   {item.status&&<Txt style={{fontSize:12,color:c.warnFg}}>{item.status}</Txt>}
   {item.stop&&<Txt weight="semibold" style={{fontSize:14,color:c.text}}>{item.stop}</Txt>}
  </View>
 </View>;
}

export function NoteRow({item}){
 return <View style={s.note}><Txt style={{fontSize:13,color:c.muted}}>{item.time?`${item.time} · `:''}{item.text}</Txt></View>;
}

export function AssistantFab({onPress}){
 return <Pressable accessibilityRole="button" accessibilityLabel="اسأل المساعد" onPress={onPress} style={s.fab}><Icon name="assistant" tint={c.onAccent} size={24}/></Pressable>;
}

// Bottom bar: three fixed destinations; only content, badges and the live dot change (§5.1).
export function TabBar({active,onSelect,badge,live}){
 return <View style={s.tabBar} role="navigation" aria-label="التنقل الرئيسي"><View style={s.tabList} accessibilityRole="tablist">
  {DESTINATIONS.map(d=>{const on=d.id===active;return <Pressable key={d.id} accessibilityRole="tab" accessibilityState={{selected:on}}
   accessibilityLabel={d.label+(d.id==='trips'&&badge?`، ${badge} يحتاج إجراء`:'')+(d.id==='now'&&live?'، الرحلة جارية':'')}
   onPress={()=>onSelect(d.id)} style={s.tab}>
   <View style={[s.tabPill,on&&{backgroundColor:c.primarySoft}]}><Icon name={d.id} tint={on?c.primary:c.muted}/></View>
   <Txt weight={on?'bold':'medium'} style={[s.tabLabel,{color:on?c.primary:c.muted}]}>{d.label}</Txt>
   {d.id==='trips'&&badge&&<View style={s.badge}><Txt weight="bold" style={s.badgeText}>{badge}</Txt></View>}
   {d.id==='now'&&live&&<View style={s.liveDot}/>}
  </Pressable>})}
 </View></View>;
}

const s=StyleSheet.create({
 txt:{color:c.text,textAlign:'right',writingDirection:'rtl',fontSize:size.md},
 muted:{color:c.muted,fontSize:size.sm},
 btn:{minHeight:touch.min,paddingHorizontal:14,borderRadius:radius.control,alignItems:'center',justifyContent:'center'},
 btnPrimary:{backgroundColor:c.primary},btnOutline:{borderWidth:1,borderColor:c.primary,backgroundColor:c.surface},btnQuiet:{borderWidth:1,borderColor:c.border,backgroundColor:c.surface},
 btnText:{fontSize:size.sm,textAlign:'center'},
 card:{backgroundColor:c.surface,borderWidth:1,borderColor:c.border,borderRadius:radius.card,padding:space.md+2,gap:space.sm+2},
 sectionHeader:{flexDirection:'row-reverse',justifyContent:'space-between',alignItems:'baseline'},
 sectionTitle:{fontSize:size.lg+1},
 stages:{flexDirection:'row-reverse',gap:6},
 stage:{flex:1,gap:6},
 track:{height:6,borderRadius:3,backgroundColor:c.border,overflow:'hidden',flexDirection:'row-reverse'},
 fill:{height:6,backgroundColor:c.primary},
 stageLabel:{fontSize:size.sm},caption:{fontSize:size.xs,color:c.muted},
 actionRow:{flexDirection:'row-reverse',alignItems:'center',gap:space.md,backgroundColor:c.surface,borderWidth:1,borderColor:c.border,borderRadius:radius.card,padding:space.md},
 actionIcon:{width:40,height:40,borderRadius:12,alignItems:'center',justifyContent:'center'},
 rowTitle:{fontSize:size.md},rowSub:{fontSize:size.sm,color:c.muted},
 listRow:{minHeight:56,paddingHorizontal:space.lg,flexDirection:'row-reverse',justifyContent:'space-between',alignItems:'center',gap:space.md,borderTopWidth:1,borderTopColor:c.divider},
 listLabel:{fontSize:size.md},listValue:{fontSize:size.sm+1,color:c.muted,textAlign:'left'},
 banner:{borderRadius:radius.control,paddingHorizontal:space.md,paddingVertical:space.sm+2},
 fab:{position:'absolute',left:16,bottom:96,width:56,height:56,borderRadius:28,backgroundColor:c.accent,alignItems:'center',justifyContent:'center',elevation:4,shadowColor:c.header,shadowOpacity:.2,shadowRadius:8,shadowOffset:{width:0,height:4}},
 tabBar:{backgroundColor:c.surface,borderTopWidth:1,borderTopColor:c.border,paddingTop:6,paddingBottom:10},
 tabList:{flexDirection:'row-reverse',justifyContent:'space-around',alignItems:'center'},
 tab:{flex:1,minWidth:0,minHeight:touch.tab,alignItems:'center',justifyContent:'center',gap:2},
 tabPill:{width:48,height:30,borderRadius:15,alignItems:'center',justifyContent:'center'},
 tabLabel:{fontSize:12,textAlign:'center'},
 badge:{position:'absolute',top:0,left:22,minWidth:18,height:18,borderRadius:9,backgroundColor:c.badge,paddingHorizontal:4,alignItems:'center',justifyContent:'center'},
 badgeText:{color:c.onBadge,fontSize:11,textAlign:'center'},
 pill:{borderRadius:8,paddingHorizontal:8,paddingVertical:2,alignSelf:'flex-start'},
 chips:{flexDirection:'row-reverse',gap:8,paddingHorizontal:16,paddingVertical:4},
 chip:{minHeight:44,minWidth:72,paddingHorizontal:12,borderRadius:12,backgroundColor:'rgba(255,255,255,.12)',alignItems:'center',justifyContent:'center'},
 chipOn:{backgroundColor:c.accent},
 chipLabel:{color:c.onHeader,fontSize:13,textAlign:'center'},chipSub:{color:c.onHeaderMuted,fontSize:11,textAlign:'center'},
 visit:{flexDirection:'row-reverse',gap:12,backgroundColor:c.surface,borderWidth:1,borderColor:c.border,borderRadius:16,padding:12},
 visitTop:{flexDirection:'row-reverse',flexWrap:'wrap',justifyContent:'space-between',alignItems:'center',gap:8},
 flags:{flexDirection:'row-reverse',flexWrap:'wrap',gap:6,alignItems:'center'},
 leg:{flexDirection:'row-reverse',gap:10,paddingVertical:8,paddingRight:44,alignItems:'center'},
 legLine:{width:2,alignSelf:'stretch',minHeight:28,backgroundColor:c.border,borderRadius:1},
 note:{backgroundColor:c.surface,borderRadius:12,borderWidth:1,borderColor:c.divider,padding:10},
 liveDot:{position:'absolute',top:4,left:30,width:10,height:10,borderRadius:5,backgroundColor:c.accent,borderWidth:2,borderColor:c.surface},
});
