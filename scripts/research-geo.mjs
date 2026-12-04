import { readFileSync } from 'node:fs';
import { geoManifest,findGeoPlace,previewGeoRoutes } from '../server/research-geo.mjs';
import { optimizeGeoRoutes } from '../server/research-geo-optimize.mjs';
const [flag,scope,...args]=process.argv.slice(2);
const usage='Usage: npm run research:geo -- --plan unified|JOURNEY_ID | --places unified|JOURNEY_ID SLOT [actual query] | --routes|--optimize unified|JOURNEY_ID selections.json';
try{
 if(!['--plan','--places','--routes','--optimize'].includes(flag)||!/^[A-Za-z0-9_-]{1,64}$/.test(scope??'')||(flag==='--plan'&&args.length)||(flag==='--places'&&!args[0])||(['--routes','--optimize'].includes(flag)&&args.length!==1))throw Object.assign(Error(usage),{code:'BAD_INPUT'});
 const path=scope==='unified'?'.rihla-research/unified.json':'.rihla-research/journeys/'+scope+'.json';
 const saved=JSON.parse(readFileSync(path,'utf8'));
 const manifest=geoManifest(saved);
 if(flag!=='--plan'&&!process.env.GOOGLE_MAPS_API_KEY)throw Object.assign(Error('Configure GOOGLE_MAPS_API_KEY in .env'),{code:'NOT_CONFIGURED'});
 const result=flag==='--plan'?manifest:flag==='--places'?await findGeoPlace(manifest,args[0],{query:args.slice(1).join(' ')||undefined}):await (flag==='--optimize'?optimizeGeoRoutes:previewGeoRoutes)(manifest,JSON.parse(readFileSync(args[0],'utf8')));
 console.log(JSON.stringify(result,null,2));
}catch(e){console.error(e.code??'GEO_PREVIEW_FAILED',e.code==='BAD_INPUT'?usage:'');process.exitCode=1}
