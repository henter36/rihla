// Real V32 asset, synthetic trip and isolated catalog. No network source.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {openFixturePublicIndex} from '../../server/public-index.mjs';

export const venueName='متحف برادو';
const grants=new WeakMap();
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const original=readFileSync(new URL('../assets/v32/prado.jpg',import.meta.url));
const reviewer={id:'reviewer',roles:['image_approver']};
export const source='https://example.org/places/museum';
const image='https://photos.example.org/public/prado.jpg';
const credit='Emilio J. Rodríguez Posada';
export function testLibrary(root,city,country){
 const now=Date.now();
 const expiry=days=>new Date(now+days*86400000).toISOString().slice(0,19)+'Z';
 const approvedUntil=expiry(7);
 const policy={version:1,policies:[{id:'venue',host:'example.org',pathPrefix:'/places',
  permission:'operator_reviewed_storage_allowed',permissionBasis:'test only',approvedUntil,
  venueDays:30,sessionDays:2,allowSearchHints:true}]};
 const imagePolicy={version:1,grants:[{id:'photos',host:'photos.example.org',pathPrefix:'/public',
  licenseLabel:'CC BY-SA 2.0',permissionBasis:'test only',approvedUntil,
  metadataStorage:true,remoteDisplay:false,binaryStorage:true,reuse:true}]};
 const index=openFixturePublicIndex(join(root,'test-library.sqlite'),policy,{imagePolicy});
 try{
  const venue={policyId:'venue',sourceKey:'museum',destination:city,name:venueName,aliases:[],
   city,country,sourceUrl:source,checkedAt:new Date(now).toISOString()};
  const [itemId]=index.importBatch({version:1,venues:[venue],sessions:[]}).venues;
  const {id}=index.proposeImage({id:'editor',roles:['image_editor']},{itemId,grantId:'photos',url:image,
   sourceUrl:'https://photos.example.org/public/museum',attribution:credit,dossierRef:'dossier-'+randomUUID(),quality:4,
   expiresAt:expiry(1)});
  index.decideImage(reviewer,id,{decision:'approve',confirmRights:true,confirmIdentity:true});
  index.storeTrustedPublicImageBinary({imageId:id,url:image,mimeType:'image/jpeg',bytes:original});
  grants.set(index,id);
  return index;
 }catch(error){index.close();throw error}
}

const remote=new WeakSet();
export async function testPhoto(page){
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
export async function checkPhoto(page,available){
 const photo=page.getByTestId('visit-photo');
 const titles=await photo.evaluateAll(nodes=>nodes.map(node=>node.alt).sort());
 assert.deepEqual(titles,available?['Clash','Fixed museum']:[]);
 const content=await page.getByTestId('traveler-program').innerText();
 assert.equal(content.includes(credit+' · CC BY-SA 2.0'),available);
 for(const card of await photo.all())await checkResponse(page,card);
 assert.equal(remote.has(page),false);
}
