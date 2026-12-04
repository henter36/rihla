// Run locally only: node server/library-demo.mjs
import {createLibraryFixture} from './library-fixture.mjs';
const {server,accounts}=createLibraryFixture();
server.listen(0,'127.0.0.1',()=>{
 console.log('Synthetic library console: http://127.0.0.1:'+server.address().port+'/library-admin/');
 for(const [name,a] of Object.entries(accounts))console.log(name+': '+a.token);
});
for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>server.close());
