import test from 'node:test';
import assert from 'node:assert/strict';
import {get} from 'node:http';
import {mkdtempSync,mkdirSync,writeFileSync,symlinkSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createFlexiblePilotReviewFixture} from '../server/flexible-pilot-review-fixture.mjs';
import {startFlexiblePilotStaticWeb} from '../server/flexible-pilot-web-static.mjs';

test('operator web export and authorized API share a loopback origin without dispatch on load',async t=>{
 const root=mkdtempSync(join(tmpdir(),'rihla-web-export-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const directory=join(root,'dist');
 mkdirSync(join(directory,'_expo'),{recursive:true});
 mkdirSync(join(directory,'assets','node_modules','@expo-google-fonts','ibm-plex-sans-arabic'),{recursive:true});
 writeFileSync(join(directory,'assets','node_modules','@expo-google-fonts','ibm-plex-sans-arabic','Arabic font.ttf'),'test font');
 writeFileSync(join(directory,'index.html'),'<html><script src="/_expo/app.js"></script></html>');
 writeFileSync(join(directory,'_expo','app.js'),'console.log("fixture")');
 writeFileSync(join(directory,'_expo','app.js.map'),'private map');
 writeFileSync(join(root,'private.txt'),'not an export');
 symlinkSync(join(root,'private.txt'),join(directory,'assets','private.js'));
 writeFileSync(join(directory,'.env'),'not public');
 const host=createFlexiblePilotReviewFixture();
 t.after(()=>new Promise(resolve=>host.server.close(resolve)));
 const base=await startFlexiblePilotStaticWeb(host,directory,{port:0});
 const page=await fetch(base);
 assert.equal(page.status,200);
 assert.match(await page.text(),/app\.js/);
 const asset=await fetch(base+'/_expo/app.js');
 assert.equal(asset.status,200);
 assert.equal(asset.headers.get('cache-control'),'no-store');
 assert.equal(await asset.text(),'console.log("fixture")');
 const fontPath='/assets/node_modules/';
 for(const scope of ['@expo-google-fonts','%40expo-google-fonts']){
  const font=await fetch(base+fontPath+scope+'/ibm-plex-sans-arabic/Arabic%20font.ttf?asset=1');
  assert.equal(font.status,200);
  assert.equal(font.headers.get('content-type'),'font/ttf');
  assert.equal(await font.text(),'test font');
 }
 for(const path of ['/.env','/_expo/app.js.map','/assets/private.js','/private.txt',
  '/assets/node_modules%2F@expo-google-fonts/ibm-plex-sans-arabic/Arabic%20font.ttf',
  '/assets/node_modules%5C@expo-google-fonts/ibm-plex-sans-arabic/Arabic%20font.ttf',
  '/assets/%ZZ','/assets/%00','/assets/node_modules/%2540expo-google-fonts/ibm-plex-sans-arabic/Arabic%20font.ttf']){
  const res=await fetch(base+path);
  assert.notEqual(res.status,200);
 }
 const health=await (await fetch(base+'/health')).json();
 assert.equal(health.providerResponses,'injected_test');
 const unauth=await fetch(base+'/unified-trip-fixture/trips');
 assert.equal(unauth.status,401);
 const list=await fetch(base+'/unified-trip-fixture/trips',{headers:{Authorization:'Bearer '+host.token}});
 assert.equal(list.status,200);
 assert.deepEqual(await list.json(),{trips:[]});
 // fetch may normalize Host before transport. Send the actual header via node:http.
 const wrong=await new Promise((resolve,reject)=>{
  const req=get(base,{headers:{Host:'untrusted.example'}},res=>{
   res.resume();
   res.on('end',()=>resolve(res.statusCode));
   res.on('error',reject);
  });
  req.on('error',reject);
 });
 assert.equal(wrong,403);
 assert.equal(host.calls(),0);
});
test('missing export does not start the review host or dispatch',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-web-empty-'));
 const host=createFlexiblePilotReviewFixture();
 t.after(()=>{host.cleanup();rmSync(dir,{recursive:true,force:true})});
 await assert.rejects(startFlexiblePilotStaticWeb(host,dir,{port:0}));
 assert.equal(host.server.listening,false);
 assert.equal(host.calls(),0);
});
