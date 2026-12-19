'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'astra-603-live-web-and-saved-edit.html'),'utf8');
const js=html.match(/<script>([\s\S]*?)<\/script>/)[1];
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
let count=0;
const check=(x,m)=>{assert.ok(x,m);count++;};
const same=(x,y,m)=>{assert.equal(JSON.stringify(x),JSON.stringify(y),m);count++;};
function boot(storage){
 class Element{
  constructor(){this.children=[];this.hidden=false;this.disabled=false;this.textContent='';this.value='';this.events={};this.attributes={};}
  append(...items){this.children.push(...items)}
  replaceChildren(...items){this.children=items}
  addEventListener(e,f){this.events[e]=f}
  setAttribute(k,v){this.attributes[k]=v}
  click(){if(!this.disabled)this.events.click?.()}
  change(v,event='change'){this.value=v;this.events[event]?.()}
 }
 const nodes=Object.fromEntries(ids.map(id=>[id,new Element()]));
 Object.assign(nodes.origin,{value:'الرياض'});Object.assign(nodes.destination,{value:'مدريد وإشبيلية'});
 nodes.firstDate.value='2026-12-22';nodes.lastDate.value='2026-12-25';
 nodes.scenario.value='blocked';nodes.saveMode.value='normal';nodes.editTime.value='09:00';
 const document={getElementById:id=>{assert.ok(nodes[id],id);return nodes[id]},createElement:()=>new Element()};
 const ctx=vm.createContext({structuredClone,document,sessionStorage:storage,console});
 vm.runInContext(js,ctx);
 return {nodes,get:code=>JSON.parse(vm.runInContext('JSON.stringify('+code+')',ctx)),run:code=>vm.runInContext(code,ctx)};
}
const mem=new Map(),storage={getItem:k=>mem.get(k)||null,setItem:(k,v)=>mem.set(k,v)};
let app=boot(storage),n=app.nodes;
function scenario(s){n.scenario.value=s;n.loadCase.click();}
function reload(){app=boot(storage);n=app.nodes;}
check(n.send.disabled,'default no approved source');
n.send.click();same(app.get('state.requests'),0,'no dispatch');
scenario('unauthorized');check(n.send.disabled,'unauthorized test account blocked');
check(!app.get('dispatch(state,approved)'),'machine rejects unauthorized account');
scenario('pilot');check(!n.send.disabled,'matching approved fixture allowed');
n.destination.change('برشلونة','input');check(n.send.disabled,'different city blocked');
check(!app.get("dispatch(state,{...approved,destination:'برشلونة'})"),'machine checks match');
n.destination.change('مدريد وإشبيلية','input');n.firstDate.change('2026-12-23','input');check(n.send.disabled,'different date blocked');
n.firstDate.change('2026-12-22','input');n.send.click();
same(app.get('state.phase'),'unknown','claim created and no reply');
same(app.get('state.requests'),1,'one simulated dispatch');
check(n.send.disabled,'no second dispatch');
n.send.click();same(app.get('state.requests'),1,'disabled second click no call');
reload();check(!n.myTrips.hidden,'reload shows pending in My Trips');
n.trips.children[0].click();check(!n.start.hidden,'read pending state');
check(n.send.disabled,'reload does not reset claim');
same(app.get('state.requests'),1,'no second request after reload');
n.serverReport.click();n.read.click();
same(app.get('state.phase'),'draft','reads matching report');
check(n.sourceBanner.textContent.includes('محاكاة'),'never presented as actual live');
same(n.days.children.length,4,'four days rendered');
same(n.flights.children.length,3,'three main legs rendered');
same(app.get('state.draft.lodging.reduce((n,l)=>n+l.nights,0)'),3,'three nights rendered');
check(n.flights.children[0].children[1].textContent.includes('بديل'),'flight alternative shown');
check(n.lodging.children[1].children[0].textContent.includes('ترشيح'),'lodging pick shown');
const draft=app.get('state.draft');
n.saveMode.value='lost';n.save.click();
same(app.get('state.phase'),'save-unknown','lost reply after save');
same(app.get('state.saves'),1,'one save accepted');
check(n.save.disabled,'cannot repeat save');
check(!app.get("recoverSave(state,{...state.saved,revision:99})"),'wrong revision refused');
check(!app.get("recoverSave(state,{...state.saved,flights:[]})"),'wrong options refused');
check(!app.get("recoverSave(state,{...state.saved,id:'other'})"),'wrong identity refused');
reload();check(!n.recover.hidden,'unknown receipt survives reload');
n.recover.click();same(app.get('state.phase'),'saved','read-only recovery');
same(app.get('state.saved'),{...draft,revision:2},'same complete plan at saved revision');
n.myTab.click();check(n.trips.children.length===1,'one saved record');
n.trips.children[0].click();same(app.get('shown'),{...draft,revision:2},'same record reopened');
same(app.get('[state.requests,state.saves]'),[1,1],'no extra generate or save');
scenario('claimed');check(n.send.disabled,'preexisting claim cannot be reused');
n.serverReport.click();n.read.click();same(app.get('state.draft.kind'),'replay','previous claim result clearly replay');
same(app.get('state.requests'),0,'reading existing report is not web dispatch');
scenario('replay');n.read.click();check(n.sourceBanner.textContent.includes('قراءة تقرير'),'replay label');
same(app.get('state.requests'),0,'no replay dispatch');
scenario('pilot');n.send.click();n.serverInvalid.click();n.read.click();
same(app.get('state.phase'),'review','invalid report cannot become draft');
check(n.send.disabled,'review-needed does not re-dispatch');
check(!app.get('save(state)'),'review-needed cannot save');
scenario('fixture');n.send.click();n.read.click();
check(n.sourceBanner.textContent.includes('اصطناعية'),'fixture remains distinct');
n.save.click();same(app.get('[state.requests,state.saves,state.phase]'),[1,1,'saved'],'fixture save and verified receipt');
scenario('protected');check(!n.myTrips.hidden,'separate edit scenario starts from saved');
n.trips.children[0].click();const original=app.get('state.saved');
check(!n.editor.hidden,'saved edit available in separate case');
n.editTime.change('10:15');n.preview.click();check(n.applyEdit.disabled,'conflict blocks commit');
check(n.delta.textContent.includes('المحمي'),'protected time explained');
same(app.get('state.saved'),original,'no change on conflict');
n.editTime.change('09:00');n.preview.click();check(!n.applyEdit.disabled,'valid delta offered');
n.cancelEdit.click();check(n.applyEdit.disabled,'cancel discards preview');
same(app.get('state.saved'),original,'cancel preserves record');
n.preview.click();n.concurrent.click();n.applyEdit.click();
check(n.delta.textContent.includes('الإصدار'),'stale revision rejected');
same(app.get('state.edits'),0,'no stale write');
same(app.get('state.saved.days'),original.days,'no stale changed day');
n.preview.click();check(n.applyEdit.disabled,'must re-read before fresh preview');
n.myTab.click();n.trips.children[0].click();n.preview.click();
check(!n.applyEdit.disabled,'new revision explicitly read');
const before=app.get('state.saved');
check(!app.get("applyEdit(state,{...state.editPreview,proposed:{...state.editPreview.proposed,lodging:[]}})"),'tampered patch rejected');
n.applyEdit.click();
const after=app.get('state.saved');
same(after.id,before.id,'identity unchanged');
same(after.revision,before.revision+1,'exactly one revision');
same(after.days[1].visits[0].time,'09:00','only flexible time changes');
const expected=structuredClone(before);expected.days[1].visits[0].time='09:00';expected.revision++;
same(after,expected,'all days, fixed visit, flight and lodging preserved');
same(app.get('[state.requests,state.saves,state.edits]'),[0,0,1],'no full regenerate, one edit');
reload();n.trips.children[0].click();same(app.get('shown'),after,'edited journey reopened exactly');
check(!/\bfetch\s*\(|XMLHttpRequest|https?:\/\//.test(js),'no network code');
check(!/<(?:img|script)[^>]+src=/.test(html),'no external assets');
console.log(count+' assertions passed (Node/DOM shim; no browser, provider, or production persistence)');
