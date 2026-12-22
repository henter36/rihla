import {createServer} from 'node:http';import {calibrationLoopback} from '/tmp/t603/branch/server/providers.mjs';
let calls=0;const s=createServer((q,r)=>{calls++;setTimeout(()=>{r.setHeader('Content-Type','application/json');r.end('{"ok":1}')},330000)});s.requestTimeout=0;s.listen(0,'127.0.0.1',async()=>{const t=Date.now();let d;
try{const r=await calibrationLoopback(s.address().port,420000,x=>{d=x});console.log('OK',JSON.stringify(r),(Date.now()-t)/1000,d,'calls',calls)}catch(e){console.log('FAIL',e.code,(Date.now()-t)/1000,d)}process.exit()});
