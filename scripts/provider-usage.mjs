import {usageStatus} from '../server/provider-usage.mjs';
try{console.log(JSON.stringify(usageStatus(),null,2))}catch(e){console.error(e.code??'USAGE_STATUS_FAILED');process.exitCode=1}
