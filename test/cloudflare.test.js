// The free scan page on Cloudflare's free plan: reading pages within its limits, one scan at a time, and results that last.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { startFixtures } from './fixture-server.js';
import { resolveBrowser } from '../src/browser.js';
import { collectDns } from '../src/dns.js';
import { checkSites } from '../src/engine.js';
import { createFetcher } from '../src/http.js';
import { Desk } from '../web/cloudflare/desk.js';
import { PER_CALL, PER_CALL_REQUESTS, groupedFollow, readPages } from '../web/cloudflare/reader.js';
import { scan } from '../web/cloudflare/scan.js';
import { createApp } from '../web/server.js';

const HOUR = 3_600_000;
const SITES = { old: 'www.example.com', new: 'new.pages.dev' };
const read = (file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');

// ---- reading pages

const reply = (status, headers = {}, body = '') => new Response(body, { status, headers });
const page = (title) => reply(200, { 'content-type': 'text/html' }, `<title>${title}</title><a href="/next">Next</a>`);

test('a reader sends back facts, not HTML', async () => {
  const [r] = await readPages([{ url: 'https://a.test/' }], { send: async () => page('Home') });
  assert.equal(r.facts.title, 'Home');
  assert.equal(r.body, null);
  assert.ok(r.bytes > 0);
  assert.deepEqual(structuredClone(r), r, 'it can cross from one object to another');
});

test('addresses are grouped, and a call never makes more requests than the free plan allows', async () => {
  const calls = [];
  // Every address redirects ten times and fails once at each stop: the most requests one address can take.
  const call = async (lane, jobs) => {
    const c = { lane, jobs: jobs.length, requests: 0 };
    calls.push(c);
    const failed = new Set();
    return readPages(jobs, {
      send: async (url) => {
        c.requests++;
        if (!failed.has(url)) {
          failed.add(url);
          throw new Error('dropped');
        }
        const [, site, hop] = /\/\/(\w+)\.test\/(\d+)/.exec(url);
        return Number(hop) < 10 ? reply(302, { location: `https://${site}.test/${Number(hop) + 1}` }) : page(site);
      },
    });
  };
  const { follow, state } = groupedFollow(call);
  const fetcher = createFetcher({ concurrency: 8, follow });
  const names = [...Array(12)].map((_, i) => `s${i}`);
  const got = await Promise.all(names.map((n) => fetcher.get(`https://${n}.test/0`)));
  assert.deepEqual(got.map((r) => r.facts?.title), names, 'every address is read in the end');
  assert.ok(calls.every((c) => c.jobs <= PER_CALL && c.requests <= PER_CALL_REQUESTS));
  assert.ok(calls.some((c) => c.jobs === PER_CALL), 'they are grouped');
  assert.equal(state.calls, calls.length);
});

test('a dropped call is tried once more, and a scan stops when its calls run out', async () => {
  let n = 0;
  const flaky = groupedFollow(async (_, jobs) => {
    if (++n === 1) throw new Error('moved');
    return jobs.map((j) => ({ url: j.url, status: 200 }));
  });
  assert.equal((await flaky.follow('https://a.test/')).status, 200);
  const broken = groupedFollow(async () => {
    throw new Error('down');
  });
  await assert.rejects(broken.follow('https://a.test/'), /down/);

  const small = groupedFollow(async (_, jobs) => jobs.map((j) => ({ url: j.url, status: 200 })), { maxCalls: 2 });
  const all = await Promise.allSettled([...Array(20)].map((_, i) => small.follow(`https://a.test/${i}`)));
  assert.equal(small.state.full, true);
  assert.equal(small.state.calls, 2);
  assert.equal(all.filter((r) => r.status === 'fulfilled').length, 2 * PER_CALL);
});

// ---- a whole scan

const dns = (domain) => collectDns(domain, { fromFile: new URL('./fixtures/dns.json', import.meta.url) });
const local = (lane, jobs) => readPages(jobs).then((r) => structuredClone(r));

test('a scan of the practice sites finds all nine blockers, and shows three without the fixes', async () => {
  const fx = await startFixtures();
  const allow = [new URL(fx.liveOrigin).host, new URL(fx.previewOrigin).host];
  const steps = [];
  let calls = 0;
  try {
    const said = await scan(
      { old: `${fx.liveOrigin}/`, new: `${fx.previewOrigin}/` },
      {
        allow,
        engine: { domain: 'www.example-studio.test' },
        dns,
        call: (lane, jobs) => (calls++, local(lane, jobs)),
        openBrowser: () => chromium.launch(resolveBrowser()),
        onStep: (step) => steps.at(-1) !== step && steps.push(step),
      },
    );
    assert.equal(said.result.blockers, 9);
    assert.equal(said.result.top.length, 3);
    assert.ok(said.result.top.every((f) => !('fix' in f) && !('prompt' in f)));
    assert.deepEqual(steps, ['live', 'preview', 'render', 'checks']);
    assert.ok(calls < 200, `${calls} calls`);

    // Without the browser it still finishes, and says what's missing.
    const blind = await scan(
      { old: `${fx.liveOrigin}/`, new: `${fx.previewOrigin}/` },
      {
        allow,
        engine: { domain: 'www.example-studio.test' },
        dns,
        call: local,
        openBrowser: async () => {
          throw new Error('Browser time limit exceeded for today');
        },
      },
    );
    assert.ok(blind.result.blockers >= 8);
    assert.ok(blind.result.notes.some((n) => /blank sections weren't checked/.test(n)));
    assert.match(blind.warn, /Rendering failed: Browser time limit/);

    const same = await scan({ old: `${fx.liveOrigin}/`, new: `${fx.liveOrigin}/` }, { allow, call: local, openBrowser: () => chromium.launch(resolveBrowser()), size: { render: 0 } });
    assert.match(same.error, /nothing to compare/);
  } finally {
    await fx.close();
  }
});

test('what a visitor is told when a site is down, blocked or too slow', async () => {
  const site = (status) => (_, jobs) => readPages(jobs, { send: async (url) => (url.includes('old.test') ? reply(status) : page('New')) });
  const go = (call, size = {}) => scan({ old: 'https://old.test/', new: 'https://new.test/' }, { allow: ['old.test', 'new.test'], call, openBrowser: null, size: { render: 0, ...size } });
  assert.match((await go(site(403))).error, /current site \(old\.test\) refused the scan/);
  assert.match((await go(site(500))).error, /answered with an error \(500\)/);
  assert.match((await go(site(530))).error, /old\.test\) didn't answer/, "530 is Cloudflare saying there's nothing there");
  assert.match((await go(() => new Promise(() => {}), { timeoutMs: 50 })).error, /took too long/);
});

test("Chromium's own error page isn't read as the site", async () => {
  const views = { desktop: { navError: 'page.goto: net::ERR_CERT_AUTHORITY_INVALID at https://new.test/', probe: { widgets: [] }, consoleErrors: [], pageErrors: [], failed: [] } };
  const result = await checkSites(
    { preview: 'https://new.test/' },
    { version: 'test', fetcher: createFetcher({ send: async () => page('New') }), renderPages: async () => [{ url: 'https://new.test/', views }] },
  );
  assert.equal(result.meta.ran.render, false);
  assert.match(result.errors[0], /Rendering failed: page\.goto: net::ERR_CERT/);
});

// ---- the desk

// Behaves like Durable Object storage: values are copied in and out, keys are listed in order.
function fakeStorage() {
  const map = new Map();
  return {
    map,
    alarm: null,
    get: async (k) => structuredClone(map.get(k)),
    async put(k, v) {
      for (const [key, value] of typeof k === 'string' ? [[k, v]] : Object.entries(k)) map.set(key, structuredClone(value));
    },
    delete: async (k) => map.delete(k),
    list: async ({ prefix = '', limit = Infinity } = {}) => new Map([...map.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, limit).map((k) => [k, structuredClone(map.get(k))])),
    async setAlarm(at) {
      this.alarm = at;
    },
    async getAlarm() {
      return this.alarm;
    },
  };
}

function setup(limits, run = async () => ({ result: { blockers: 2, later: 1 } })) {
  const t = { now: Date.UTC(2027, 0, 4, 10), runs: [], storage: fakeStorage(), lines: [] };
  let n = 0;
  t.desk = () =>
    new Desk({
      storage: t.storage,
      limits,
      now: () => t.now,
      id: () => String(++n).padStart(16, '0'),
      log: (l) => t.lines.push(l),
      scan: (job, onStep) => (t.runs.push(job), run(job, onStep, t)),
    });
  // Like Cloudflare: the alarm is cleared before the handler runs.
  t.tick = (desk) => ((t.storage.alarm = null), desk.tick());
  return t;
}

test('a scan is queued at once, shows where it is, and its result outlives a restart', async () => {
  let go;
  const t = setup({}, async (_, onStep) => {
    onStep('preview', 12);
    await new Promise((resolve) => (go = resolve));
    return { result: { blockers: 2, later: 1 } };
  });
  const desk = t.desk();
  const [status, { id }] = await desk.add(SITES, 'a');
  assert.equal(status, 202);
  assert.deepEqual((await desk.view(id))[1], { state: 'queued', old: 'www.example.com', new: 'new.pages.dev', ahead: 0 });
  assert.equal(t.storage.alarm, t.now, 'it starts now');
  const ticking = t.tick(desk);
  while (!go) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual((await desk.view(id))[1], { state: 'running', old: 'www.example.com', new: 'new.pages.dev', step: 'preview', n: 12 });
  t.now += 1000;
  const [, second] = await desk.add(SITES, 'b');
  assert.equal((await desk.view(second.id))[1].ahead, 1);
  go();
  await ticking;
  assert.equal(t.storage.alarm, t.now, 'the next one starts straight away');
  assert.deepEqual((await t.desk().view(id))[1], { state: 'done', old: 'www.example.com', new: 'new.pages.dev', result: { blockers: 2, later: 1 } });
  assert.ok(!t.lines.join().includes('example.com'), "the log doesn't say who scanned what");
});

test('result links are 16 characters the page and the Worker accept', async () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const [, { id }] = await new Desk({ storage: fakeStorage(), log: () => {} }).add(SITES, 'a');
    assert.match(id, /^[\w-]{16}$/);
    seen.add(id);
  }
  assert.equal(seen.size, 200);
});

test('bad addresses are turned away and use nothing up', async () => {
  const t = setup();
  const desk = t.desk();
  assert.equal((await desk.add({ old: '10.0.0.1', new: 'new.pages.dev' }, 'a'))[0], 400);
  assert.equal((await desk.add({ old: 'example.com', new: 'example.com/new' }, 'a'))[1].field, 'new');
  assert.equal(t.storage.map.size, 0);
});

test('limits: per visitor each hour, per day in all, and how many can wait', async () => {
  const t = setup({ perHour: 2, perDay: 4, waiting: 3 });
  const desk = t.desk();
  const go = async (who) => (await desk.add(SITES, who))[0];
  assert.deepEqual([await go('a'), await go('a'), await go('a')], [202, 202, 429]);
  assert.deepEqual([await go('b'), await go('b')], [202, 503], 'three are waiting');
  for (let i = 0; i < 3; i++) await t.tick(desk);
  assert.equal(t.runs.length, 3);
  assert.deepEqual([await go('b'), await go('c')], [202, 503], 'four today');
  assert.match((await desk.add(SITES, 'c'))[1].error, /today's limit/);
  t.now += 24 * HOUR;
  assert.equal(await go('a'), 202, 'a new day');
});

test('a scan cut off by a restart is run once more, then given up on', async () => {
  const t = setup({}, () => new Promise(() => {})); // never ends, like an object that was shut down
  const [, { id }] = await t.desk().add(SITES, 'a');
  t.tick(t.desk());
  await new Promise((r) => setTimeout(r, 20));
  const second = t.desk();
  assert.equal((await second.view(id))[1].state, 'running');
  assert.equal(t.storage.alarm, t.now, 'a waiting visitor starts it again if nothing else has');
  t.tick(second);
  await new Promise((r) => setTimeout(r, 20));
  const third = t.desk();
  await t.tick(third);
  assert.equal(t.runs.length, 2);
  assert.match((await third.view(id))[1].error, /our side/);
});

test('our own failure is tried twice, a refusal once', async () => {
  const t = setup({}, async () => {
    throw new Error('boom');
  });
  const desk = t.desk();
  const [, { id }] = await desk.add(SITES, 'a');
  await t.tick(desk);
  assert.equal((await desk.view(id))[1].state, 'running');
  await t.tick(desk);
  assert.match((await desk.view(id))[1].error, /our side/);
  assert.equal(t.runs.length, 2);

  const r = setup({}, async () => ({ error: 'The new site (new.pages.dev) refused the scan.' }));
  const other = r.desk();
  const [, asked] = await other.add(SITES, 'a');
  await r.tick(other);
  assert.match((await other.view(asked.id))[1].error, /refused/);
  assert.equal(r.runs.length, 1);
});

test('everything is deleted: visitors after an hour, results after a day', async () => {
  const t = setup();
  const desk = t.desk();
  const [, { id }] = await desk.add(SITES, '203.0.113.7');
  await t.tick(desk);
  assert.equal(t.storage.alarm, t.now + HOUR);
  t.now += HOUR;
  await t.tick(desk);
  assert.ok(![...t.storage.map.keys()].some((k) => k.startsWith('visits:')));
  t.now += 24 * HOUR;
  assert.equal((await desk.view(id))[0], 404);
  await t.tick(desk);
  assert.equal(t.storage.map.size, 0);
  assert.equal(t.storage.alarm, null, 'and it stops waking up');
});

test('the page has the same security headers in both places', async () => {
  const app = await createApp({ log: () => {} });
  const base = `http://127.0.0.1:${await app.listen(0, '127.0.0.1')}`;
  try {
    const headers = (await fetch(base)).headers;
    for (const line of (await read('web/public/_headers')).split('\n').filter((l) => l.startsWith('  '))) {
      const [name, value] = line.trim().split(/: (.*)/);
      assert.equal(headers.get(name), value, name);
    }
  } finally {
    await app.close();
  }
});
