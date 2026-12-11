import {report} from './report.mjs';

const args = process.argv.slice(2);
if (args.length !== 3) {
  console.error('Usage: node cli.mjs <catalog.json> <baseline.json> <candidate.json>');
  process.exitCode = 2;
} else {
  try {
    console.log(JSON.stringify(await report(...args), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
