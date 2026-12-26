// Downloads the parts of the dashboard that are not open yet, one at a time while the browser has nothing to do.
type Load = () => Promise<unknown>;

const waiting: Load[] = [];
let running = false;

export const preloadLater = (load: Load) => { waiting.push(load); };

const idle = () => new Promise<void>((done) => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => done(), { timeout: 3000 });
  else setTimeout(done, 200); // Safari
});

/** Parts found along the way (the tabs of the server page) are included. Stops at the first failure: opening that part reports it. */
export async function preloadAll(wait: () => Promise<void> = idle): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (waiting.length) {
      await wait();
      await waiting.shift()!();
    }
  } catch { /* offline, or 7Server was updated */ } finally {
    running = false;
  }
}

/** The browser's "save data" setting: then only what is opened is downloaded. */
export const savesData = () => (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true;
