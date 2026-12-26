import assert from 'node:assert/strict';
import { preloadAll, preloadLater } from './preload';

const log: string[] = [];
const part = (name: string, then?: () => void) => preloadLater(async () => { log.push(name); then?.(); });
const wait = async () => { log.push('-'); };

// One at a time, and parts that a part brings along are loaded too.
part('page', () => part('tab'));
part('terminal');
await Promise.all([preloadAll(wait), preloadAll(wait)]);
assert.deepEqual(log, ['-', 'page', '-', 'terminal', '-', 'tab']);

// A failed download is not thrown and stops the rest; a later call goes on with it.
log.length = 0;
preloadLater(() => Promise.reject(new Error('404')));
part('next');
await preloadAll(wait);
assert.deepEqual(log, ['-']);
await preloadAll(wait);
assert.deepEqual(log, ['-', '-', 'next']);
console.log('preload ok');
