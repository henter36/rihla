// Isolated browser regression only. No external image or provider requests.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {openFixturePublicIndex} from '../../server/public-index.mjs';

export const source='https://example.org/places/museum';
const image='https://photos.example.org/public/museum.png';
const credit='Test museum photographer';
export function testLibrary(root,city,country){
 const now=Date.now();
 const expiry=days=>new Date(now+days*86400000).toISOString().slice(0,19)+'Z';
 const approvedUntil=expiry(7);
 const policy={version:1,policies:[{id:'venue',host:'example.org',pathPrefix:'/places',
  permission:'operator_reviewed_storage_allowed',permissionBasis:'test only',approvedUntil,
  venueDays:30,sessionDays:2,allowSearchHints:true}]};
 const imagePolicy={version:1,grants:[{id:'photos',host:'photos.example.org',pathPrefix:'/public',
  licenseLabel:'Test license',permissionBasis:'test only',approvedUntil,
  metadataStorage:true,remoteDisplay:true,binaryStorage:false,reuse:false}]};
 const index=openFixturePublicIndex(join(root,'test-library.sqlite'),policy,{imagePolicy});
 try{
  const venue={policyId:'venue',sourceKey:'museum',destination:city,name:'Fixed museum',aliases:[],
   city,country,sourceUrl:source,checkedAt:new Date(now).toISOString()};
  const [itemId]=index.importBatch({version:1,venues:[venue],sessions:[]}).venues;
  const {id}=index.proposeImage({id:'editor',roles:['image_editor']},{itemId,grantId:'photos',url:image,
   sourceUrl:'https://photos.example.org/public/museum',attribution:credit,dossierRef:'dossier-'+randomUUID(),quality:4,
   expiresAt:expiry(1)});
  index.decideImage({id:'reviewer',roles:['image_approver']},id,{decision:'approve',confirmRights:true,confirmIdentity:true});
  return index;
 }catch(error){index.close();throw error}
}
export async function testPhoto(page){
 // Fulfil only the image bytes. Matching, rights and attribution come from SQLite.
 await page.route(image,route=>route.fulfill({contentType:'image/png',
  body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')}));
}
export async function checkPhoto(page,available){
 const photo=page.getByTestId('visit-photo');
 assert.equal(await photo.count(),available?1:0);
 assert.equal((await page.getByTestId('traveler-program').innerText()).includes(credit),available);
 if(available){
  assert.equal(await photo.getAttribute('src'),image);
  await photo.evaluate(node=>node.decode());
 }
}
