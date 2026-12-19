'use strict';
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const html=readFileSync(join(__dirname,'astra-598-optional-origin.html'),'utf8');
const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
let checks=0;
function check(condition,message){assert.ok(condition,message);checks++;}
function same(a,b,message){assert.equal(JSON.stringify(a),JSON.stringify(b),message);checks++;}
function boot(storage){
 class Node {
  constructor(){this.children=[];this.hidden=false;this.disabled=false;this.textContent='';this.value='';this.attributes={};this.events={};}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  setAttribute(name,val){this.attributes[name]=val;}
  addEventListener(name,cb){this.events[name]=cb;}
  click(){if(!this.disabled)this.events.click?.();}
  change(value){this.value=value;this.events.change?.();}
 }
 const nodes=Object.fromEntries(ids.map(id=>[id,new Node()]));
 nodes.context.value='unknown';nodes.origin.value='riyadh';nodes.flightChoice.value='early';
 const document={getElementById(id){assert.ok(nodes[id],id);return nodes[id];},createElement(){return new Node();}};
 const context=vm.createContext({structuredClone,document,sessionStorage:storage,console});
 vm.runInContext(script,context);
 return {nodes,eval:code=>JSON.parse(vm.runInContext('JSON.stringify('+code+')',context))};
}
const values=new Map();
const storage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value)};
const a=boot(storage),n=a.nodes;
check(!n.start.hidden,'starts on new trip');
n.context.change('denied');n.generate.click();
const denied=a.eval('current');
same(denied.origin,null,'refused account context stays unknown');
same(denied.transport,{outbound:null,inbound:null},'no invented transport');
check(denied.days.length===4,'four days displayed');
check(denied.lodging.map(l=>l.nights).reduce((x,y)=>x+y)===3,'three nights');
check(n.days.children.length===4,'DOM renders four days');
check(n.stays.children.length===2,'DOM renders both cities');
check(n.flights.children.length===3,'DOM renders unknown transport and suggested boundaries');
same(denied.total,null,'no fabricated total');
check(!n.save.disabled,'incomplete transportation does not block planning save');
n.save.click();
check(n.save.disabled,'save reflected');
n.myTab.click();check(n.savedList.children.length===1,'exactly one saved trip');
let b=boot(storage);check(!b.nodes.myTrips.hidden,'reload goes to My Trips');
b.nodes.savedList.children[0].click();
same(b.eval('current'),denied,'same full plan on reopen');
check(b.nodes.message.textContent.includes('دون إعادة'),'read-only feedback');
b.nodes.chooseOrigin.click();b.nodes.flightChoice.change('late');
check(b.nodes.apply.disabled,'a conflicting arrival cannot be applied');
check(b.nodes.impact.textContent.includes('الموعد'),'reason visible');
b.nodes.apply.click();same(b.eval('current'),denied,'conflict leaves trip unchanged');
b.nodes.cancel.click();same(b.eval('current'),denied,'cancel preserves trip');
b.nodes.chooseOrigin.click();b.nodes.origin.change('jeddah');b.nodes.flightChoice.change('early');
check(!b.nodes.apply.disabled,'feasible focused transport completion enabled');
b.nodes.apply.click();const changed=b.eval('current');
same(changed.id,denied.id,'same identity');same(changed.revision,denied.revision+1,'new proposed revision');
same(changed.days,denied.days,'unchanged days and protected appointment');
same(changed.lodging,denied.lodging,'no changed lodging alternatives or recommendation');
same(changed.origin,{city:'jeddah',source:'traveler'},'known city from explicit choice');
check(changed.transport.outbound.alternatives.length===2&&changed.transport.inbound.alternatives.length===2,'flight alternatives visible');
same(changed.bookingExecuted,false,'not a booking');
b.nodes.myTab.click();b.nodes.savedList.children[0].click();
same(b.eval('current'),denied,'uncommitted preview did not change persisted record');
b.nodes.chooseOrigin.click();b.nodes.origin.change('jeddah');b.nodes.apply.click();
b.nodes.save.click();b=boot(storage);
check(b.nodes.savedList.children.length===1,'update preserves one saved trip');
b.nodes.savedList.children[0].click();same(b.eval('current'),changed,'reloaded updated plan matches all content');
b.nodes.newTab.click();b.nodes.context.change('allowed');b.nodes.generate.click();
let known=b.eval('current');same(known.origin,{city:'riyadh',source:'account'},'authorized account city used automatically');
check(known.transport.outbound!==null,'known departure shows flights');
check(b.nodes.originPreview.hidden,'known city does not force question');
b.nodes.newTab.click();b.nodes.context.change('typed');b.nodes.generate.click();
same(b.eval('current.origin'),{city:'jeddah',source:'traveler'},'explicit departure carried');
b.nodes.newTab.click();b.nodes.context.change('unknown');b.nodes.generate.click();
same(b.eval('current.origin'),null,'unknown remains unknown');
check(!/\bfetch\s*\(|XMLHttpRequest|https?:\/\//.test(script),'no external call');
check(!/<(?:img|script)[^>]+src=/.test(html),'no external assets');
console.log(checks+' assertions passed (DOM shim, no browser or live provider)');
