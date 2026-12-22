import {createServer} from 'node:http';
const s=createServer((q,r)=>setTimeout(()=>{r.setHeader('Content-Type','application/json');r.end('{}')},330000));s.requestTimeout=0;s.listen(0,'127.0.0.1',async()=>{const t=Date.now();
try{const r=await fetch(`http://127.0.0.1:${s.address().port}/`,{method:'POST',body:'{}',redirect:'error',signal:AbortSignal.timeout(420000)});console.log('OK',r.status,(Date.now()-t)/1000)}catch(e){console.log('FAIL',e.name,e.cause?.code??e.message,(Date.now()-t)/1000)}process.exit()});
