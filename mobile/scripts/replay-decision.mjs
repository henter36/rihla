import assert from 'node:assert/strict';

export async function openSavedModel(read,click){
 const [model]=await Promise.all([read('/model'),click('افتح البرنامج')]);
 return model;
}

export async function waitForDraft(page,button,canApprove){
 const approve=button('اعتمد البرنامج للتخطيط');
 if(canApprove)await approve.waitFor();
 else await page.getByText(/مسودة محفوظة تحتاج/).waitFor();
 assert.equal(await approve.count(),canApprove?1:0);
}

export function checkPromotion(before,after){
 assert.equal(before.decision.stage,'draft');
 assert.equal(before.decision.canApprove,true);
 assert.equal(after.decision.stage,'conditional');
 assert.deepEqual(after,{...before,revision:before.revision+1,decision:{...before.decision,stage:'conditional'}});
}

export function expectedDrops(lost,edited){
 if(!lost)return [];
 return edited?['save','edit']:['save'];
}
