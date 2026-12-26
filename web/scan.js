// One free scan, in its own process: a page that hangs, crashes or eats memory takes this down, not the server.
// The parent sends { old, new, ... } once. This sends back progress, then one result or failure.
import { runCheck } from '../src/run.js';
import { openGate, resolvePublic } from './gate.js';
import { answer, noSuchSite } from './result.js';

export async function scan(job, onStep = () => {}) {
  const { maxPages, render, sandbox, allow = [], engine = {} } = job;
  // Look both hosts up first, to give a clear reason before any crawling.
  for (const [which, url] of [['current', job.old], ['new', job.new]]) {
    const u = new URL(url);
    try {
      await resolvePublic(u.hostname, Number(u.port || (u.protocol === 'https:' ? 443 : 80)), { allow });
    } catch (e) {
      return { error: e.code === 'NOT_FOUND' ? noSuchSite(which, u.host) : `${u.host} isn't a public web address, so it can't be scanned.` };
    }
  }

  const gate = await openGate({ allow, maxBytes: job.maxBytes });
  try {
    const run = () =>
      runCheck({
        ...engine,
        live: job.old,
        preview: job.new,
        maxPages,
        render,
        sandbox,
        lighthouse: false,
        maxBody: 2_000_000,
        proxy: gate.url,
        log: (_, { step, n } = {}) => step && onStep(step, n),
      });
    return await answer(job, run, { maxPages, full: () => gate.state.full });
  } finally {
    await gate.close();
  }
}

if (process.argv[2] === '--child') {
  process.once('message', async (job) => {
    let last = '';
    const onStep = (step, n = 0) => {
      const key = `${step} ${n}`;
      if (key !== last) process.send({ step, n });
      last = key;
    };
    let said;
    try {
      said = await scan(job, onStep);
    } catch (e) {
      said = { crash: String(e.stack || e) };
    }
    process.send(said, () => process.exit(0));
  });
  // The server is gone: stop too.
  process.once('disconnect', () => process.exit(1));
}
