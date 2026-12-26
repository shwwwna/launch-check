// One free scan on Cloudflare: the same engine as on a computer, with pages read by PageReader objects, a browser from
// Browser Run and DNS over HTTPS.
import { checkSites } from '../../src/engine.js';
import { ask, collectDns } from '../../src/dns.js';
import { createFetcher } from '../../src/http.js';
import { renderIn } from '../../src/render-pages.js';
import { answer, noSuchSite } from '../result.js';
import { PER_CALL, groupedFollow } from './reader.js';

export const SIZE = {
  maxPages: 100, // per site
  render: 3, // pages of the new site opened in the browser
  renderMs: 60_000, // the free plan has ten minutes of browser time a day
  timeoutMs: 180_000,
  lanes: 2,
};

// Whether a name has an address. A failed lookup counts as yes: the scan will find out.
async function exists(host) {
  const found = await Promise.all(['A', 'AAAA'].map((type) => ask(host, type).catch(() => null)));
  return found.some((r) => r === null || r.length > 0);
}

// call(lane, jobs) reaches a PageReader. openBrowser() gives a Playwright browser. engine and dns are for tests.
export async function scan(job, { call, openBrowser, allow = [], size = {}, engine = {}, dns = (domain) => collectDns(domain, { system: false }), onStep = () => {} }) {
  const { maxPages, render, renderMs, timeoutMs, lanes } = { ...SIZE, ...size };
  for (const [which, url] of [['current', job.old], ['new', job.new]]) {
    const { host, hostname } = new URL(url);
    if (!allow.includes(host) && !(await exists(hostname))) return { error: noSuchSite(which, host) };
  }

  const reader = groupedFollow(call, { lanes });
  async function renderPages({ urls, homeUrl, onProgress }) {
    const browser = await openBrowser();
    try {
      return await renderIn(browser, { urls, homeUrl, onProgress, views: ['desktop', 'mobile', 'small'], navTimeout: 15_000, timeLimit: renderMs });
    } finally {
      await browser.close().catch(() => {});
    }
  }
  const run = () =>
    checkSites(
      { ...engine, live: job.old, preview: job.new, maxPages, render, log: (_, { step, n } = {}) => step && onStep(step, n) },
      { version: 'web', fetcher: createFetcher({ concurrency: lanes * PER_CALL, follow: reader.follow }), renderPages, collectDns: dns },
    );

  let timer;
  const tooLong = new Promise((resolve) => {
    timer = setTimeout(() => {
      reader.stop(new Error('out of time'));
      resolve({ error: 'The scan took too long, so it was stopped. These sites may be slow or too big for the free scan.' });
    }, timeoutMs);
  });
  try {
    return await Promise.race([answer(job, run, { maxPages, full: () => reader.state.full }), tooLong]);
  } finally {
    clearTimeout(timer);
  }
}
