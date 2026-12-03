// Run locally; no customer data in arguments, logs, source or public CI.
import {createRequire} from 'node:module';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {readFile, stat} from 'node:fs/promises';
import {prepareOnboarding, submitOnboarding} from './providers/onboarding.mjs';
import {onboardingJournal} from './providers/onboarding-journal.mjs';
const mode = process.argv[2];
if (!['--prepare','--submit'].includes(mode) || process.argv.length !== 3) throw Error('Usage: node onboard.mjs --prepare|--submit');
const privateDir = new URL('./data/', import.meta.url);
const config = new URL('onboarding.json', privateDir);
if ((await stat(config)).mode & 0o077) throw Error('Private configuration must be mode 0600');
const {providerId,customer,authorization} = JSON.parse(await readFile(config,'utf8'));
const require = createRequire(import.meta.url);
let chromium;
try { ({chromium} = require('patchright')); }
catch { ({chromium} = require(join(homedir(),'.config/npm-global/lib/node_modules/patchright-mcp/node_modules/patchright'))); }
const browser = await chromium.launch({headless:mode === '--submit'});
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  if (mode === '--prepare') {
    // No actual submission in preview; only the explicitly authorised mode submits.
    await page.route('**/website/form/**', route=>route.abort());
    await page.route('**/website/form/', route=>route.abort());
    await prepareOnboarding(page,providerId,customer);
    console.log('Prepared; review the private browser window. Press Enter to close.');
    process.stdin.resume(); await new Promise(resolve=>process.stdin.once('data',resolve));
  } else {
    const result = await submitOnboarding(page,providerId,customer,authorization,onboardingJournal(new URL('onboarding-journal/',privateDir).pathname));
    console.log(result.state);
  }
} catch { console.error('Onboarding failed; inspect private journal and reconcile any attempted submission.'); process.exitCode=1; }
finally { await browser.close(); }
