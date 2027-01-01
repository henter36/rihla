import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readDevToolsPort} from '../scripts/library-browser-port.mjs';

test('DevToolsActivePort must contain a complete valid port before browser connection',t=>{
 const directory=mkdtempSync(join(tmpdir(),'rihla-port-'));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const file=join(directory,'DevToolsActivePort');
 assert.equal(readDevToolsPort(file),null);
 for(const content of ['', '3','38123','0\n','65536\n','123abc\n','\n',' 123\n']){
  writeFileSync(file,content);
  assert.equal(readDevToolsPort(file),null,JSON.stringify(content));
 }
 writeFileSync(file,'38123\n/devtools/browser/test');
 assert.equal(readDevToolsPort(file),38123);
 writeFileSync(file,'65535\r\n/devtools/browser/test');
 assert.equal(readDevToolsPort(file),65535);
 unlinkSync(file);
 assert.equal(readDevToolsPort(file),null);
});
