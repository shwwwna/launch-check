// The Cloudflare side of the free scan page: limits, results that outlive the scanner, and settings that must agree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Desk } from '../web/cloudflare/desk.js';
import { createApp } from '../web/server.js';

const HOUR = 3_600_000;
const SITES = { old: 'www.example.com', new: 'new.pages.dev' };
const read = (file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');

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
  };
}

function setup(limits) {
  const t = { now: Date.UTC(2027, 0, 4, 10), awake: false, broken: false, jobs: new Map(), posts: 0, full: false };
  t.scanner = {
    running: () => t.awake,
    async ready() {
      if (t.broken) throw new Error('no capacity');
      if (!t.awake) t.jobs.clear();
      t.awake = true;
    },
    async post(body) {
      if (t.full) return { status: 503, body: {} };
      const id = `job-${++t.posts}`;
      t.jobs.set(id, { state: 'running', old: body.old, new: body.new, step: 'live', n: 3 });
      return { status: 202, body: { id } };
    },
    get: async (id) => (t.jobs.has(id) ? { status: 200, body: t.jobs.get(id) } : { status: 404, body: {} }),
  };
  t.storage = fakeStorage();
  let n = 0;
  t.desk = new Desk({ storage: t.storage, scanner: t.scanner, limits, now: () => t.now, id: () => String(++n).padStart(16, '0'), log: () => {} });
  t.finish = (result = { blockers: 2 }) => {
    for (const [id, job] of t.jobs) t.jobs.set(id, { ...job, state: 'done', result });
  };
  return t;
}

test('a scan is queued at once, runs when the scanner wakes, and its result outlives the scanner', async () => {
  const t = setup();
  const [status, { id }] = await t.desk.add(SITES, 'a');
  assert.equal(status, 202);
  assert.equal(t.awake, false, 'the visitor gets an answer before the scanner is awake');
  assert.deepEqual((await t.desk.view(id))[1], { state: 'queued', old: 'www.example.com', new: 'new.pages.dev', ahead: 0 });
  assert.equal(t.storage.alarm, t.now);
  await t.desk.tick();
  assert.equal((await t.desk.view(id))[1].state, 'running');
  assert.ok(t.storage.alarm > t.now && t.storage.alarm < t.now + 5000, 'it looks again soon');
  t.finish();
  await t.desk.tick();
  t.awake = false;
  t.jobs.clear();
  assert.equal((await t.desk.view(id))[1].result.blockers, 2);
  assert.equal(t.storage.alarm, t.now + HOUR, 'nothing keeps the scanner awake');
  await t.desk.tick();
  assert.equal(t.awake, false, 'tidying up does not wake it');
});

test('result links are 16 characters the page and the Worker accept', async () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const desk = new Desk({ storage: fakeStorage(), scanner: null, log: () => {} });
    const [, { id }] = await desk.add(SITES, 'a');
    assert.match(id, /^[\w-]{16}$/);
    seen.add(id);
  }
  assert.equal(seen.size, 200);
});

test('bad addresses never wake the scanner or use up a scan', async () => {
  const t = setup();
  assert.equal((await t.desk.add({ old: '10.0.0.1', new: 'new.pages.dev' }, 'a'))[0], 400);
  assert.equal((await t.desk.add({ old: 'example.com', new: 'example.com/new' }, 'a'))[1].field, 'new');
  assert.equal(t.storage.map.size, 0);
});

test('limits: per visitor each hour, per day in all, and how many can wait', async () => {
  const t = setup({ perHour: 2, perDay: 4, waiting: 3 });
  const go = async (who) => (await t.desk.add(SITES, who))[0];
  assert.deepEqual([await go('a'), await go('a'), await go('a')], [202, 202, 429]);
  assert.deepEqual([await go('b'), await go('b')], [202, 503], 'three are waiting');
  await t.desk.tick();
  t.finish();
  await t.desk.tick();
  assert.deepEqual([await go('b'), await go('c')], [202, 503], 'four today');
  assert.match((await t.desk.add(SITES, 'c'))[1].error, /today's limit/);
  t.now += 24 * HOUR;
  assert.equal(await go('a'), 202, 'a new day');
});

test('a scan is handed over again when the scanner restarts, once', async () => {
  const t = setup();
  const [, { id }] = await t.desk.add(SITES, 'a');
  await t.desk.tick();
  t.awake = false;
  await t.desk.tick();
  assert.equal(t.posts, 2);
  assert.equal((await t.desk.view(id))[1].state, 'running');
  t.awake = false;
  await t.desk.tick();
  assert.equal((await t.desk.view(id))[1].state, 'failed');
  assert.equal(t.posts, 2);
});

test("a scanner that won't start, is full or never answers ends in a clear message", async () => {
  const t = setup();
  t.broken = true;
  const [, { id }] = await t.desk.add(SITES, 'a');
  await t.desk.tick();
  assert.equal((await t.desk.view(id))[1].state, 'queued');
  t.now += 4 * 60_000;
  await t.desk.tick();
  assert.match((await t.desk.view(id))[1].error, /our side/);

  const f = setup();
  f.full = true;
  const [, second] = await f.desk.add(SITES, 'a');
  await f.desk.tick();
  assert.equal((await f.desk.view(second.id))[1].state, 'queued');
  f.now += 26 * 60_000;
  await f.desk.tick();
  assert.match((await f.desk.view(second.id))[1].error, /too long/);
});

test('everything is deleted: visitors after an hour, results after a day', async () => {
  const t = setup();
  const [, { id }] = await t.desk.add(SITES, '203.0.113.7');
  await t.desk.tick();
  t.finish();
  await t.desk.tick();
  t.now += HOUR;
  await t.desk.tick();
  assert.ok(![...t.storage.map.keys()].some((k) => k.startsWith('visits:')));
  t.now += 24 * HOUR;
  assert.equal((await t.desk.view(id))[0], 404);
  t.storage.alarm = null;
  await t.desk.tick();
  assert.equal(t.storage.map.size, 0);
  assert.equal(t.storage.alarm, null, 'and it stops waking up');
});

test('settings that live in two places agree', async () => {
  const lock = JSON.parse(await read('package-lock.json'));
  const version = lock.packages['node_modules/playwright-core'].version;
  assert.match(await read('Dockerfile'), new RegExp(`playwright:v${version.replaceAll('.', '\\.')}-`), 'the image has the Chromium this playwright-core expects');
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
