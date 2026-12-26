// One free scan, in its own process: a page that hangs, crashes or eats memory takes this down, not the server.
// The parent sends { old, new, ... } once. This sends back progress, then one result or failure.
import { runCheck } from '../src/run.js';
import { openGate, resolvePublic } from './gate.js';

export const TOP = 3;

const hostOf = (url) => new URL(url).host;

// What a visitor may see: the count of blockers and the first three, without the fixes. Anything left out here never
// leaves the server, so the page's source doesn't give away the full report.
export function freeResult(result, { maxPages }) {
  const by = (sev) => result.findings.filter((f) => f.severity === sev);
  const blockers = by('P0');
  const notes = [];
  const crawled = result.meta.urlsCrawled;
  if (crawled.live >= maxPages || crawled.preview >= maxPages) notes.push(`This scan reads up to ${maxPages} addresses on each site, and one of these has more. There may be blockers on the rest.`);
  if (!result.meta.ran.render) notes.push("The new site couldn't be opened in a browser, so blank sections weren't checked.");
  if (!result.meta.ran.dns) notes.push("The domain's DNS records couldn't be checked.");
  if (result.errors.some((e) => /^The \w+ check failed/.test(e))) notes.push("One group of checks didn't finish, so this list may be incomplete.");
  return {
    old: hostOf(result.meta.liveOrigin),
    new: hostOf(result.meta.previewOrigin),
    blockers: blockers.length,
    later: by('P1').length + by('P2').length,
    top: blockers.slice(0, TOP).map((f) => ({ title: f.title, problem: f.problem, dayOne: f.dayOne })),
    pages: result.meta.pages,
    notes,
  };
}

// Turns the engine's reason ("403 (forbidden, ...) from https://...") into a sentence for the visitor.
function cantOpen(which, url, reason) {
  const host = hostOf(url);
  const said = String(reason).replace(/ from https?:.*$/, '');
  if (/^40[13]/.test(said)) return `The ${which} site (${host}) refused the scan. It may have a password or bot protection. Turn that off for a few minutes, then scan again.`;
  if (/^5\d\d/.test(said)) return `The ${which} site (${host}) answered with an error (${said}). Check that it opens in your browser, then scan again.`;
  return `The ${which} site (${host}) didn't answer. Check that the address opens in your browser, then scan again.`;
}

export async function scan(job, onStep = () => {}) {
  const { maxPages, render, sandbox, allow = [], engine = {} } = job;
  // Look both hosts up first, to give a clear reason before any crawling.
  for (const [which, url] of [['current', job.old], ['new', job.new]]) {
    const u = new URL(url);
    try {
      await resolvePublic(u.hostname, Number(u.port || (u.protocol === 'https:' ? 443 : 80)), { allow });
    } catch (e) {
      return { error: e.code === 'NOT_FOUND' ? `There's no site at ${u.host}. Check the spelling of the ${which} site's address.` : `${u.host} isn't a public web address, so it can't be scanned.` };
    }
  }

  const gate = await openGate({ allow, maxBytes: job.maxBytes });
  try {
    const result = await runCheck({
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
    if (gate.state.full) return { error: 'These sites are too big for the free scan.' };
    const live = result.errors.find((e) => e.startsWith('Live site: '));
    if (live) return { error: cantOpen('current', job.old, live.slice('Live site: '.length)) };
    if (new URL(result.meta.liveOrigin).origin === new URL(result.meta.previewOrigin).origin) return { error: `Both addresses lead to ${hostOf(result.meta.liveOrigin)}. The new site may already be live, so there's nothing to compare.` };
    // warn is for the server's log: what the engine couldn't do, such as opening the browser.
    return { result: freeResult(result, { maxPages }), warn: result.errors.join('; ') };
  } catch (e) {
    if (gate.state.full) return { error: 'These sites are too big for the free scan.' };
    const m = /^Couldn't load the preview: (.*)/.exec(e.message);
    if (m) return { error: cantOpen('new', job.new, m[1]) };
    throw e;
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
    let answer;
    try {
      answer = await scan(job, onStep);
    } catch (e) {
      answer = { crash: String(e.stack || e) };
    }
    process.send(answer, () => process.exit(0));
  });
  // The server is gone: stop too.
  process.once('disconnect', () => process.exit(1));
}
