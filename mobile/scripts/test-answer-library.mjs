// Isolated browser regression only. No external image or provider requests.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {openFixturePublicIndex} from '../../server/public-index.mjs';

import {openGeneralOperatorAccess} from '../../server/reference-general-operator-access.mjs';

// The caller owns the index. Keep it on the host across private session restarts.
export function openTestAnswerOperator(directory,options){
 if(options.testOnly!==true||options.travelerAnswer!==true||options.liveEnabled)throw new Error('Test answer mode required');
 const access=openGeneralOperatorAccess(directory,options);
 return {access,testOnly:true,travelerAnswer:true,libraryIndex:options.libraryIndex};
}

export const source='https://example.org/places/museum';
const image='https://photos.example.org/public/museum.png';
const credit='Test museum photographer';
const alternate='https://photos.example.org/public/alternate.png';
const alternateCredit='Other photographer';
export function testLibrary(root,city,country){
 const {index,now,expiry}=museumCatalog(root,'Test license',false);
 try{
  const venue={policyId:'venue',sourceKey:'museum',destination:city,name:'Fixed museum',aliases:[],
   city,country,sourceUrl:source,checkedAt:new Date(now).toISOString()};
  const [itemId]=index.importBatch({version:1,venues:[venue],sessions:[]}).venues;
  for(const [url,attribution,quality] of [[image,credit,4],[alternate,alternateCredit,3]]){
   const {id}=index.proposeImage({id:'editor',roles:['image_editor']},{itemId,grantId:'photos',url,
    sourceUrl:'https://photos.example.org/public/museum',attribution,dossierRef:'dossier-'+randomUUID(),quality,
    expiresAt:expiry(1)});
   index.decideImage({id:'reviewer',roles:['image_approver']},id,{decision:'approve',confirmRights:true,confirmIdentity:true});
  }
  return index;
 }catch(error){index.close();throw error}
}
export async function testPhoto(page,failFirst=false){
 // Fulfil only the image bytes. Matching, rights and attribution come from SQLite.
 const deliver=route=>route.fulfill({contentType:'image/png',
  body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')});
 await page.route(image,failFirst?route=>route.abort():deliver);
 await page.route(alternate,deliver);
}
export async function checkPhoto(page,available,failFirst=false){
 const expected=failFirst?alternate:image;
 if(available)await page.locator(`img[data-testid="visit-photo"][src="${expected}"]`).first().waitFor();
 const photo=page.getByTestId('visit-photo');
 // The fixed visit and the conflicting alternative share the museum.
 const titles=await photo.evaluateAll(nodes=>nodes.map(node=>node.alt).sort());
 assert.deepEqual(titles,available?['Clash','Fixed museum']:[]);
 const content=await page.getByTestId('traveler-program').innerText();
 assert.equal(content.includes(credit),available&&!failFirst);
 assert.equal(content.includes(alternateCredit),available&&failFirst);
 for(const card of await photo.all()){
  assert.equal(await card.getAttribute('src'),expected);
  await card.evaluate(node=>node.decode());
 }
}

export function museumCatalog(root,licenseLabel,stored,alternative=false){
 const now=Date.now();
 const expiry=days=>new Date(now+days*86400000).toISOString().slice(0,19)+'Z';
 const approvedUntil=expiry(7);
 const policy={version:1,policies:[{id:'venue',host:'example.org',pathPrefix:'/places',
  permission:'operator_reviewed_storage_allowed',permissionBasis:'test only',approvedUntil,
  venueDays:30,sessionDays:2,allowSearchHints:true}]};
 const imagePolicy={version:1,grants:[{id:'photos',host:'photos.example.org',pathPrefix:'/public',
  licenseLabel,permissionBasis:'test only',approvedUntil,
  metadataStorage:true,remoteDisplay:!stored,binaryStorage:stored,reuse:stored}]};
 if(alternative)imagePolicy.grants.push({...imagePolicy.grants[0],id:'alternate',host:'alt.example.org',
  remoteDisplay:true,binaryStorage:false,reuse:false,licenseLabel:'Alternative license'});
 const index=openFixturePublicIndex(join(root,'test-library.sqlite'),policy,{imagePolicy});
 return {index,now,expiry};
}
