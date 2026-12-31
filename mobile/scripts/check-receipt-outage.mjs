// Browser test only. Discard completed GET responses, never fabricate a receipt.
import assert from 'node:assert/strict';

async function loseReadback(page,pattern,times){
 if(!times)return ()=>{};
 let dropped=0;
 await page.route(pattern,async route=>{
  assert.equal(route.request().method(),'GET');
  const response=await route.fetch({maxRedirects:0});
  assert.ok(response.ok());
  await response.dispose();
  dropped++;
  await route.abort();
 },{times});
 return ()=>assert.equal(dropped,times);
}

export async function checkReceiptOutage({page,click,writes,label,save=false,repeated=false,single=false,timings}){
 const path=save?'**/me/trips':'**/trips/*/model';
 const count=single?1:0;
 const verifyDrop=await loseReadback(page,path,repeated?2:count);
 await click(label);
 if(!repeated)return verifyDrop;
 const retry='تحقق من الحفظ دون إعادة الإرسال';
 await page.getByRole('button',{name:retry,exact:true}).waitFor();
 verifyDrop();
 const before=writes.slice();
 if(save){
  const verifyAgain=await loseReadback(page,path,2);
  await click(retry);
  await page.getByText(/لم نتمكن من مطابقة النسخة بعد/).waitFor();
  verifyAgain();
 }
 const started=performance.now();
 await click(retry);
 await page.getByText(/المعروض هو النسخة السابقة/).waitFor({state:'detached'});
 assert.deepEqual(writes,before);
 timings.push({operation:save?'save':'edit',recheckMs:Math.round(performance.now()-started)});
 return verifyDrop;
}
