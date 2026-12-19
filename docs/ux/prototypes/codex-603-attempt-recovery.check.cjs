const assert=require('node:assert/strict');
const nodes=Object.fromEntries([...require('fs').readFileSync(require('node:path').join(__dirname,'codex-603-attempt-recovery.html'),'utf8').matchAll(/id="(\w+)"/g)].map(m=>[m[1],{}]));
const document={getElementById:id=>nodes[id]};
const source=require('fs').readFileSync(require('node:path').join(__dirname,'codex-603-attempt-recovery.html'),'utf8').split('<script>')[1].split('</script>')[0];
require('vm').runInNewContext(source+'\n('+checks.toString()+')()', {document,assert,console});
function checks(){
 let count=0;
 function check(actual,expected){assert.deepStrictEqual(actual,expected);count++}
 const click=id=>el(id).onclick();
 const select=t=>{el('time').value=String(t);el('time').onchange()};
 for(const mode of ['offline','changed','invalid','foreign','replay','claimed']){
  begin(mode);click('start');click('drop');click('read');click('save');
  check(calls,0);check(state,mode);check(el('start').disabled,true);
 }
 click('receive');check(state,'replay');check(calls,0);
 for(const route of ['start','drop']){
  begin('ready');click(route);state=undefined;calls=undefined;click('read');click('start');click('receive');click('read');
  check(state,'draft');check(calls,1);check(reads,2);click('save');click('save');click('read');click('open');
  check(state,'opened');check(calls,1);
 }
 for(const t of [600,675]){reset();select(t);click('preview');check(el('commit').disabled,true);click('commit');check(db,initial())}
 for(const t of [630,660]){reset();select(t);click('preview');check(db,initial());click('commit');click('commit');click('refresh');check(view,{...initial(),start:t,leg:t+60,rev:2})}
 reset();click('preview');click('other');click('commit');check(db,{...initial(),rev:2,start:570,leg:630});check(view.rev,1);check(el('diff').textContent.includes('تغيّرت'),true);click('refresh');check(view,db);
 reset();click('preview');select(675);click('commit');check(db,initial());
 for(const bad of [{id:'other'},{owner:'x'},{activity:'museum'},{start:NaN},{rev:0}]){
  check(Boolean(apply({...candidate(db,630),...bad})),true);check(db,initial())
 }
 console.log(count+' checks passed');
}