// Chrome creates DevToolsActivePort before the complete port line may be
// visible. Do not let an empty or partial line become an HTTP default port.
import {readFileSync} from 'node:fs';

export function readDevToolsPort(file){
 let contents;
 try{contents=readFileSync(file,'utf8')}
 catch(error){
  if(error.code==='ENOENT'){return null}
  throw error;
 }
 const match=/^([1-9]\d{0,4})\r?\n/.exec(contents);
 if(!match)return null;
 const port=Number(match[1]);
 return port<=65535?port:null;
}
