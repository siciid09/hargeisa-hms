// DEMO dataset runner (tests/demo): same browser settings as the live role tests, run on demand only.
// Own output folder and reporter, so it never touches the live suite's results.
import base from './playwright.roles.config.mjs';

export default { ...base, testDir: './tests/demo', reporter: 'line', outputDir: './tests/browser-live/_walk/out-demo' };
