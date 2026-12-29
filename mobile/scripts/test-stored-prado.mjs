// Real V32 asset, synthetic trip and isolated catalog. No network source.
import {readFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {museumCatalog,source} from './test-answer-library.mjs';

export const venueName='متحف برادو';
const broken=process.argv.includes('--broken-photo');
const damagedFirst=process.argv.includes('--damaged-first');
const alternative='https://alt.example.org/public/second.png';
const rejected=new WeakSet();
const grants=new WeakMap();
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const original=readFileSync(new URL('../assets/v32/prado.jpg',import.meta.url));
const reviewer={id:'reviewer',roles:['image_approver']};
export {source};
const image='https://photos.example.org/public/prado.jpg';
const credit='Emilio J. Rodríguez Posada';
export function testLibrary(root,city,country){
 const {index,now,expiry}=museumCatalog(root,'CC BY-SA 2.0',true,broken);
 try{
  const venue={policyId:'venue',sourceKey:'museum',destination:city,name:venueName,aliases:[],
   city,country,sourceUrl:source,checkedAt:new Date(now).toISOString()};
  const [itemId]=index.importBatch({version:1,venues:[venue],sessions:[]}).venues;
  const {id}=index.proposeImage({id:'editor',roles:['image_editor']},{itemId,grantId:'photos',url:image,
   sourceUrl:'https://photos.example.org/public/museum',attribution:credit,dossierRef:'dossier-'+randomUUID(),quality:4,
   expiresAt:expiry(1)});
  index.decideImage(reviewer,id,{decision:'approve',confirmRights:true,confirmIdentity:true});
  index.storeTrustedPublicImageBinary({imageId:id,url:image,mimeType:'image/jpeg',bytes:broken?original.subarray(0,24):original});
  if(broken)addAlternative(index,itemId,expiry(1));
  if(damagedFirst)addDamagedFirst(index,itemId,expiry(1));
  grants.set(index,id);
  return index;
 }catch(error){index.close();throw error}
}

function addDamagedFirst(index,itemId,expiresAt){
 const url='https://photos.example.org/public/damaged.jpg';
 const {id}=index.proposeImage({id:'editor',roles:['image_editor']},{itemId,grantId:'photos',url,
  sourceUrl:'https://photos.example.org/public/damaged',attribution:'Damaged candidate',
  dossierRef:'dossier-'+randomUUID(),quality:5,expiresAt});
 index.decideImage(reviewer,id,{decision:'approve',confirmRights:true,confirmIdentity:true});
 index.storeTrustedPublicImageBinary({imageId:id,url,mimeType:'image/jpeg',bytes:original.subarray(0,24)});
}
function addAlternative(index,itemId,expiresAt){
 const {id}=index.proposeImage({id:'editor',roles:['image_editor']},{itemId,grantId:'alternate',url:alternative,
  sourceUrl:'https://alt.example.org/public/museum',attribution:'Second photographer',
  dossierRef:'dossier-'+randomUUID(),quality:3,expiresAt});
 index.decideImage(reviewer,id,{decision:'approve',confirmRights:true,confirmIdentity:true});
}
const remote=new WeakSet();
export async function testPhoto(page){
 if(broken||damagedFirst){
  page.on('response',response=>{
   if(response.url().includes('/general/test-photo/')&&response.status()===404)rejected.add(page);
  });
 }
 if(broken){
  await page.route(alternative,route=>route.fulfill({contentType:'image/png',
   body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')}));
 }
 await page.route('https://photos.example.org/**',route=>{
  remote.add(page);
  return route.abort();
 });
}
export function currentPhoto(page){
 return page.getByTestId('visit-photo').first().evaluate(node=>node.src);
}
export async function checkRetired(page,url){
 assert.equal((await page.request.get(url)).status(),404);
}
export async function checkRevoked(page,index){
 const url=await currentPhoto(page);
 const id=grants.get(index);
 assert.equal(digest(index.readReusablePublicImageBinary(id).bytes),digest(original));
 index.revokeImage(reviewer,id);
 await checkRetired(page,url);
 console.log('Prado original unchanged, revoked link refused',digest(original));
}
async function checkResponse(page,card){
 const url=await card.evaluate(async node=>{
  await node.decode();
  if(node.naturalWidth<=1||node.naturalHeight<=1)throw new Error('Expected a photograph');
  return node.src;
 });
 assert.ok(url.startsWith(new URL(page.url()).origin+'/general/test-photo/'));
 const result=await page.request.get(url);
 assert.equal(result.status(),200);
 assert.equal(result.headers()['content-type'],'image/png');
 assert.equal(result.headers()['cache-control'],'no-store');
 assert.equal(result.headers()['x-content-type-options'],'nosniff');
 assert.equal((await fetch(url)).status,401);
 assert.equal((await page.request.get(url+'?imageId=x')).status(),404);
 assert.equal((await page.request.get(url,{headers:{'sec-fetch-site':'cross-site'}})).status(),403);
 const {default:sharp}=await import('sharp');
 const expected=await sharp(original).rotate().resize({width:1080,height:1080,fit:'inside',withoutEnlargement:true}).raw().toBuffer();
 const displayed=await sharp(await result.body()).raw().toBuffer();
 assert.equal(digest(displayed),digest(expected));
}
async function checkAlternative(page,photo){
 await page.waitForFunction(url=>{
  const images=document.querySelectorAll('img[data-testid="visit-photo"]');
  return images.length===2&&Array.from(images).every(node=>node.src===url&&node.naturalWidth>0);
 },alternative);
 assert.ok(rejected.has(page));
 const content=await page.getByTestId('traveler-program').innerText();
 assert.ok(content.includes('Second photographer · Alternative license'));
 assert.ok(!content.includes(credit)&&!content.includes('alt.example.org'));
 assert.equal(await photo.count(),2);
}
export async function checkPhoto(page,available){
 const photo=page.getByTestId('visit-photo');
 if(broken&&available)await checkAlternative(page,photo);
 if(damagedFirst&&available){
  await page.waitForFunction(()=>{
   const nodes=document.querySelectorAll('img[data-testid="visit-photo"]');
   return nodes.length===2&&Array.from(nodes).every(node=>node.naturalWidth>1);
  });
  assert.ok(rejected.has(page));
  assert.equal(await page.getByText(/Damaged candidate/).count(),0);
 }
 const titles=await photo.evaluateAll(nodes=>nodes.map(node=>node.alt).sort());
 assert.deepEqual(titles,available?['Clash','Fixed museum']:[]);
 const content=await page.getByTestId('traveler-program').innerText();
 assert.equal(content.includes(credit+' · CC BY-SA 2.0'),available&&!broken);
 if(!broken)for(const card of await photo.all())await checkResponse(page,card);
 assert.equal(remote.has(page),false);
}

async function savedSession(page){
 const url=new URL(await currentPhoto(page));
 const {trips}=await (await page.request.get(new URL('/me/trips',url).href)).json();
 assert.equal(trips.length,1);
 const {id,requestId}=trips[0];
 assert.ok(id&&requestId);
 const response=await page.request.get(url.href);
 assert.equal(response.status(),200);
 return {url,id,requestId,pixels:digest(await response.body())};
}
async function denyOther(page,own,other){
 assert.equal((await page.request.get(other.url.href)).status(),401);
 await checkRetired(page,new URL(other.url.pathname,own.url).href);
 const result=await page.request.get(new URL('/trips/'+other.id+'/model',own.url).href);
 assert.ok([403,404,409,422].includes(result.status()));
 assert.ok(!(await result.text()).includes(other.requestId));
}
export async function checkIsolation(first,second){
 const a=await savedSession(first),b=await savedSession(second);
 assert.notEqual(a.requestId,b.requestId);
 assert.notEqual(a.id,b.id);
 assert.notEqual(a.url.pathname,b.url.pathname);
 assert.equal(a.pixels,b.pixels);
 await denyOther(first,a,b);
 await denyOther(second,b,a);
 console.log('Two distinct saved trips, one shared public photo, private links refused both ways');
}
