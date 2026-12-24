import test from 'node:test';
import assert from 'node:assert/strict';
import {checkCheckoutRows} from '../mobile/scripts/recorded-tokyo.mjs';

const hotel={id:'h',name:'فندق تجريبي'};
const day={visits:[{id:'v'}],legs:[
 {fromId:'d:start',toId:'v'},{fromId:'v',toId:'h'},{fromId:'h',toId:'d:end'}
]};
const approach={kind:'leg',text:'من فندق تجريبي إلى المتحف'};
const visit={kind:'visit',text:'المتحف'};
const back={kind:'leg',text:'إلى فندق تجريبي · توقف في فندق تجريبي'};
const onward={kind:'leg',text:'من فندق تجريبي إلى المطار'};

test('checkout evidence requires the return and onward rows in sequence',()=>{
 checkCheckoutRows(day,hotel,[approach,visit,back,onward]);
 for(const rows of [
  [approach,back,visit,onward],
  [approach,visit,onward,back],
  [{...approach,text:back.text},visit,{...back,text:'إلى فندق تجريبي'},onward],
  [approach,visit,back,{...onward,text:'من المتحف إلى المطار'}]
 ])assert.throws(()=>checkCheckoutRows(day,hotel,rows));
});
