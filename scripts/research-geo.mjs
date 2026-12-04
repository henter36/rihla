import { readFileSync } from 'node:fs';
import { geoManifest,findGeoPlace,previewGeoRoutes } from '../server/research-geo.mjs';
import { optimizeGeoRoutes } from '../server/research-geo-optimize.mjs';
import { transportPlan,previewTransport } from '../server/research-transport.mjs';
const [flag,scope,...args]=process.argv.slice(2);
const usage='Usage: npm run research:geo -- --plan unified|JOURNEY_ID | --places unified|JOURNEY_ID SLOT [actual query] | --routes|--optimize unified|JOURNEY_ID selections.json | --transport-plan unified|JOURNEY_ID | --transport unified|JOURNEY_ID selections.json policy.json';
try{
 if(!['--plan','--places','--routes','--optimize','--transport-plan','--transport'].includes(flag)||!/^[A-Za-z0-9_-]{1,64}$/.test(scope??'')||(['--plan','--transport-plan'].includes(flag)&&args.length)||(flag==='--transport'&&args.length!==2)||(flag==='--places'&&!args[0])||(['--routes','--optimize'].includes(flag)&&args.length!==1))throw Object.assign(Error(usage),{code:'BAD_INPUT'});
 const path=scope==='unified'?'.rihla-research/unified.json':'.rihla-research/journeys/'+scope+'.json';
 const saved=JSON.parse(readFileSync(path,'utf8'));
 const manifest=geoManifest(saved);
 if(!['--plan','--transport-plan'].includes(flag)&&!process.env.GOOGLE_MAPS_API_KEY)throw Object.assign(Error('Configure GOOGLE_MAPS_API_KEY in .env'),{code:'NOT_CONFIGURED'});
 const result=flag==='--transport-plan'?transportPlan(manifest,saved):flag==='--transport'?await previewTransport(manifest,saved,JSON.parse(readFileSync(args[0],'utf8')),JSON.parse(readFileSync(args[1],'utf8'))):flag==='--plan'?manifest:flag==='--places'?await findGeoPlace(manifest,args[0],{query:args.slice(1).join(' ')||undefined}):await (flag==='--optimize'?optimizeGeoRoutes:previewGeoRoutes)(manifest,JSON.parse(readFileSync(args[0],'utf8')));
 console.log(JSON.stringify(result,null,2));
}catch(e){console.error(e.code??'GEO_PREVIEW_FAILED',e.code==='BAD_INPUT'?usage:'');process.exitCode=1}
