'use strict';
// Offline tests of the self-contained proposal only. Use trusted local files.
// Run with node RIHLA-Checks-v26.cjs from any directory.
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const assert = require('node:assert/strict')
const root = process.argv[2] || __dirname
const html = fs.readFileSync(path.join(root, 'RIHLA-Nearby-v26.html'), 'utf8')
const source = html.split('<script>')[1].split('</script>')[0]
const mem = new Map()
const els = new Map()
function el(key) {
 if (!els.has(key)) els.set(key, {style:{},setAttribute(){},removeAttribute(){},focus(){},scrollIntoView(){}})
 return els.get(key)
}
let checks=0
function eq(a,b){assert.deepStrictEqual(a,b); checks++}
const context = vm.createContext({
 eq, dump:()=>JSON.stringify([...mem.entries()]),
 document:{getElementById:el, querySelector:el, addEventListener(){}, body:el('body')},
 window:{addEventListener(){},scrollTo(){}},
 localStorage:{getItem:k=>mem.get(k)||null,setItem:(k,v)=>mem.set(k,v)},
 setTimeout(){},clearTimeout(){}
})
vm.runInContext(source,context,{timeout:5000})
function tests(){
 eq(view26,'home')
 eq($('app').innerHTML.includes('طلعة اليوم'),true)
 eq($('app').innerHTML.includes('id="destination"'),false)
 eq(dump(),'[]')
 prompt26='مطعم إيطالي قريب'
 free26()
 eq(near.kind,2)
 eq(near.origin,null)
 mockPermission()
 deny26()
 eq(near.query,prompt26)
 eq(blocked26,true)
 placeInput='حي مجهول'
 manualOrigin()
 eq(near.origin,null)
 placeInput='حي النخيل'
 manualOrigin()
 eq(near.origin,0)
 eq(ranked26(near).list[0].v.name,'ريحان')
 eq(trip,null)
 shortcut26('سوشي')
 eq(ranked26(near).list.length,0)
 shortcut26('')
 goOrigin(0,'mock')
 const first=ranked26(near).list[0].v.id
 goOrigin(1)
 eq(first!==ranked26(near).list[0].v.id,true)
 goOrigin(1,'mock',true)
 eq(ranked26(near).list.length,0)
 eq(results26().includes('الموقع تقريبي'),true)
 goOrigin(0)
 eq(assess26([14],near).why,'closed')
 eq(assess26([15],near).missing,true)
 near.open=true
 eq(assess26([15],near).why,'hours')
 near.open=false
 near.budget=100
 eq(assess26([15],near).why,'budget')
 near.party=3
 eq(assess26([11],near).why,'budget')
 changeMode26(0)
 near.span=60
 eq(assess26([0],near).total,46)
 eq(assess26([0],near).back,9)
 eq(assess26([1],near).why,'time')
 near.span=45
 eq(assess26([0],near).why,'time')
 near.span=240
 eq(assess26([3],near).uncertain,true)
 eq(assess26([4],near).why,'closed')
 near.budget=0
 eq(ranked26(near).list.every(a=>!a.missing&&a.fees===0),true)
 near.budget=150
 append26(0)
 eq(near.kind,2)
 eq(near.add,0)
 const combined=assess26([0,9],near)
 eq(combined.total,81)
 eq(combined.fees,72)
 eq(combined.ok,true)
 preview26([0,9])
 eq($('overlay').innerHTML.includes('الرجوع'),true)
 save26([0,9]);save26([0,9])
 eq(shelf.length,1)
 eq(dump().includes('النخيل'),false)
 eq(dump().includes(prompt26),false)
 eq(JSON.stringify(readShelf()),'[[0,9]]')
 homeGo26();reopen26(0)
 eq(near.origin,null)
 goOrigin(0)
 eq($('overlay').innerHTML.includes('ممشى الظلال ثم خبز وحطب'),true)
 closeSheet()
 changeMode26(1)
 eq(assess26([7],near).why,'route')
 eq(assess26([5],near).total,90)
 near.span=60
 eq(assess26([5],near).why,'time')
 changeMode26(2)
 near.query='<img src=x onerror=alert(1)>'
 query26()
 eq($('app').innerHTML.includes('<img src=x'),false)
 eq(parse26('طلعة برية بالقرب مني').kind,1)
 eq(parse26('مطعم برجر لثلاثة أشخاص').kind,2)
 eq(parse26('مطعم برجر لثلاثة أشخاص').party,3)
 for(const raw of ['اقترح طلعة لليوم','رحلة برية بالقرب مني','ابحث عن مطعم قريب من موقعي','مطعم برجر لشخصين']){
  enter26(parse26(raw).kind,raw);goOrigin(0)
  eq(ranked26(near).list.length>0,true)
 }
 eq(near.party,2)
 near.budget=50
 changeMode26(1)
 eq(near.budget,50)
 eq(near.party,2)
 eq(parse26('طلعة اليوم لمدة ساعتين').span,120)
 eq(parse26('مطعم بميزانية ١٠٠ ريال').budget,100)
 for(const kind of [0,1,2])for(const origin of [0,1,2])for(const span of [60,240])for(const mode of ['walk','car']){
  const s={...fresh26(kind),origin,span,mode,party:4,budget:100}
  const list=ranked26(s).list
  eq(list.every(a=>a.total<=span&&a.at<=s.start+span&&a.fees<=100&&!a.missing&&a.back<=s.max&&a.stops.every(x=>x.leg<=s.max)),true)
 }
 homeGo26()
 enter26(3)
 eq($('app').innerHTML.includes('id="destination"'),true)
 f={...blank(),places:['برشلونة']}
 begin()
 const {p,os}=current()
 eq(p.flex,true)
 eq(costs(p,os).full,9210)
 eq(altResult(p,os,0).c.full,8573)
 selectAvailable(true);batchPoints(true)
 eq(balance(),0)
 setBatchDates();batchSend('hotel0')
 eq(record('hotel0').status,'waiting')
 eq(selectedRows(current().os).length,3)
 reply('hotel0',true)
 eq(record('hotel0').status,'confirmed')
 const before=JSON.stringify(trip)
 homeGo26();enter26(2);goOrigin(0);save26([9]);homeGo26();travel26(true)
 eq(JSON.stringify(trip),before)
 eq(moveDates(1),false)
 eq(record('hotel0').status,'confirmed')
}
vm.runInContext('('+tests.toString()+')()',context,{timeout:8000})
eq(/navigator\.geolocation|fetch\(|XMLHttpRequest|sendBeacon\(/.test(source),false)
console.log('RIHLA v26 — '+checks+' assertions passed (offline fixtures)')

