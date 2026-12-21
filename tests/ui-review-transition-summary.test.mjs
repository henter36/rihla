import test from 'node:test';
import assert from 'node:assert/strict';
import {transitionSummary} from '../mobile/ui/review-transition-summary.cjs';

const clear={number:1,claimed:1,projected:1,excluded:0,unmatched:0,legs:[{diagnostics:[]}]};
test('missing transition audit is distinct from an audited day without links',()=>{
 assert.equal(transitionSummary([]),null);
 const empty={...clear,claimed:0,projected:0,legs:[]};
 assert.deepEqual(transitionSummary([empty]),{claimed:0,projected:0,excluded:0,unmatched:0,flagged:[]});
});
test('an excluded link and an unmatched replacement do not cancel one another',()=>{
 const replaced={...clear,number:2,excluded:1,unmatched:1};
 const excluded={...clear,number:3,projected:0,excluded:1};
 const unmatched={...clear,number:4,projected:2,unmatched:1};
 assert.deepEqual(transitionSummary([clear,replaced,excluded,unmatched]),
  {claimed:4,projected:4,excluded:2,unmatched:2,flagged:[replaced,excluded,unmatched]});
});
test('retained links with repeated notes flag their day once, preserving original order and numbering',()=>{
 const leg={diagnostics:[{text:'note'},{text:'note'}]};
 const day={...clear,number:3,claimed:2,projected:2,legs:[leg,leg]};
 const days=Object.freeze([clear,{...clear,number:2},day]);
 const before=structuredClone(days);
 assert.deepEqual(transitionSummary(days).flagged,[day]);
 assert.deepEqual(days,before);
});
