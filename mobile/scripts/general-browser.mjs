// Establish the single-use cookie before rendering the first traveler page.
// Neither credentials nor scenario data enter the page URL or a browser binding.
export async function enterTravelerWeb(page,web){
 const login=await page.request.post(web.base+'/general/login',{headers:{Authorization:'Bearer '+web.ticket},maxRedirects:0});
 if(!login.ok())throw new Error('Local session unavailable');
 await page.goto(web.base+'/');
}
