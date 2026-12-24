import {enterTravelerWeb} from './general-browser.mjs';
// Trusted Expo export, EXPO_PUBLIC_RIHLA_APP_MODE=traveler-general-rehearsal.
// CHROME_BIN=/path/to/chrome node mobile/scripts/launch-general-web.mjs /absolute/export
// Single synthetic session. Closing Chrome deletes the local test data.
import {once} from 'node:events';
import {isAbsolute} from 'node:path';
import {chromium} from 'playwright-core';
import {openGeneralWeb} from './general-web-host.mjs';

const directory=process.argv[2];
if(process.argv.length!==3||!directory||!isAbsolute(directory)||!process.env.CHROME_BIN)throw new Error('Set CHROME_BIN and give one absolute export directory');
const web=await openGeneralWeb(directory);
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:false});
 const page=await browser.newPage({serviceWorkers:'block'});
 await enterTravelerWeb(page,web);
 await once(page,'close');
}finally{
 await browser?.close();
 await web.close();
}
