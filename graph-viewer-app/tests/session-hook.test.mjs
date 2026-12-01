// A regression test for the bug that shipped: `useSession` lost its "ask the server who is
// calling" effect, so the status stayed 'checking' FOREVER and the sign-in form never
// appeared - the app was stuck on "Checking session…" with no way to sign in.
//
// The frontend has no test runner, so this is a plain Node script (run: node tests/
// session-hook.test.mjs) that checks the SOURCE for the two properties that matter:
//
//   1. the hook actually asks the server (the effect that calls refresh()), and
//   2. 'checking' can never be a permanent state (the bounded wait).
//
// Why source inspection and not a rendering test: a rendering test needs a DOM, a
// renderer and a mocking layer, none of which this project has. The bug was a deleted
// line, and a deleted line is exactly what source inspection catches.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, '..', 'src', 'utils', 'session.js'), 'utf8');

let failures = 0;
const check = (name, condition) => {
  if (condition) {
    console.log('  ok   ' + name);
  } else {
    console.log('  FAIL ' + name);
    failures += 1;
  }
};

console.log('useSession asks the server who is calling');
check(
  'the hook calls refresh() from an effect (the line that was deleted)',
  /useEffect\(\(\) => \{\s*refresh\(\);\s*\}, \[refresh\]\)/.test(source)
);
check(
  'the hook does not depend on the effect to reach a non-checking state alone',
  /SESSION_CHECK_TIMEOUT_MS/.test(source)
);

console.log("'checking' can never be a permanent state");
check(
  'a bounded wait turns a hanging check into "anonymous"',
  /setTimeout\(\(\) => \{[\s\S]{0,200}setStatus\('anonymous'\)/.test(source)
);
check(
  'the timeout invalidates the pending answer (a late one cannot undo a sign-in)',
  /setTimeout\(\(\) => \{[\s\S]{0,200}seqRef\.current \+= 1/.test(source)
);
check(
  'the wait is bounded by a named constant',
  /const SESSION_CHECK_TIMEOUT_MS = \d+;/.test(source)
);

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
