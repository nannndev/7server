// Run: npx tsx src/features/deployments/lib/log.test.ts
import assert from 'node:assert/strict';
import { matchingLines } from './log';

const log = 'npm ci\nERROR: x\nok\nan error.*';
assert.deepEqual(matchingLines(log, ' error '), [{ line: 2, text: 'ERROR: x' }, { line: 4, text: 'an error.*' }]);
assert.deepEqual(matchingLines(log, '.*').map((l) => l.line), [4], 'not a pattern');
assert.deepEqual(matchingLines(log, 'nothing'), []);
console.log('deploy log search ok');
