// The free scan page: the network guard, the address rules, and a full scan of the practice sites through the server.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFixtures } from './fixture-server.js';
import { createFetcher } from '../src/http.js';
import { proxiedSend } from '../src/proxy.js';
import { resolveBrowser } from '../src/browser.js';
import { renderPages } from '../src/render.js';
import { isPublicAddress, openGate, resolvePublic } from '../web/gate.js';
import { readAddress, visitorKey } from '../web/rules.js';
import { createApp } from '../web/server.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));

test('only public addresses pass', () => {
  for (const ip of ['1.1.1.1', '104.21.92.152', '172.15.0.1', '172.32.0.1', '2606:4700::1111']) assert.equal(isPublicAddress(ip), true, ip);
  for (const ip of [
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'fd00:ec2::254', '::ffff:127.0.0.1', '::ffff:a00:1', '64:ff9b::a00:1', '2002:a00:1::', '2001:db8::1', 'not-an-ip', '',
  ]) assert.equal(isPublicAddress(ip), false, ip);
});

test('a host is refused when any of its addresses is private, and on odd ports', async () => {
  const lookup = (addresses) => async () => addresses.map((address) => ({ address }));
  assert.deepEqual(await resolvePublic('ok.example', 443, { lookup: lookup(['1.1.1.1']) }), ['1.1.1.1']);
  await assert.rejects(resolvePublic('mixed.example', 443, { lookup: lookup(['1.1.1.1', '10.0.0.1']) }), { code: 'PRIVATE' });
  await assert.rejects(resolvePublic('[::1]', 80), { code: 'PRIVATE' });
  await assert.rejects(resolvePublic('ok.example', 22, { lookup: lookup(['1.1.1.1']) }), { code: 'PORT' });
  await assert.rejects(resolvePublic('gone.example', 443, { lookup: async () => { throw new Error('ENOTFOUND'); } }), { code: 'NOT_FOUND' });
});

test('the gate blocks private hosts, including through a redirect', async () => {
  let secretHits = 0;
  const secret = http.createServer((req, res) => (secretHits++, res.end('secret')));
  const secretPort = await listen(secret);
  const site = http.createServer((req, res) => {
    if (req.url === '/jump') return res.writeHead(302, { location: `http://127.0.0.1:${secretPort}/` }).end();
    res.end('hello');
  });
  const sitePort = await listen(site);
  const gate = await openGate({ allow: [`127.0.0.1:${sitePort}`] });
  try {
    const fetcher = createFetcher({ send: proxiedSend(gate.url) });
    const ok = await fetcher.get(`http://127.0.0.1:${sitePort}/`);
    assert.equal(ok.status, 200);
    for (const url of [`http://127.0.0.1:${secretPort}/`, `http://localhost:${secretPort}/`, `http://127.0.0.1:${sitePort}/jump`, 'http://169.254.169.254/latest/meta-data/', gate.url]) {
      const r = await fetcher.get(url);
      assert.equal(r.status, 0, `${url} must fail, not answer`);
    }
    // Chromium asks for plain http this way instead of tunnelling.
    const direct = await new Promise((resolve) => {
      http.get({ host: '127.0.0.1', port: new URL(gate.url).port, path: `http://127.0.0.1:${secretPort}/` }, (r) => resolve(r.statusCode)).on('error', (e) => resolve(e.code));
    });
    assert.equal(direct, 'ECONNRESET');
    assert.equal(secretHits, 0);
  } finally {
    await gate.close();
    secret.close();
    site.close();
  }
});

test("a page opened in Chromium can't reach private hosts either", async () => {
  const hits = new Set();
  const secret = http.createServer((req, res) => (hits.add(req.url), res.end('secret')));
  secret.on('upgrade', (req, socket) => (hits.add(req.url), socket.destroy()));
  const secretPort = await listen(secret);
  const udp = dgram.createSocket('udp4');
  udp.on('message', () => hits.add('webrtc'));
  await new Promise((r) => udp.bind(0, '127.0.0.1', r));
  const site = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<h1>Hi</h1><img src="http://127.0.0.1:${secretPort}/img"><iframe src="http://localhost:${secretPort}/frame"></iframe><script>
      fetch('http://127.0.0.1:${secretPort}/fetch', { mode: 'no-cors' }).catch(() => {});
      new WebSocket('ws://127.0.0.1:${secretPort}/socket');
      const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${udp.address().port}' }] });
      pc.createDataChannel('x'); pc.createOffer().then((o) => pc.setLocalDescription(o));
    </script>`);
  });
  const url = `http://127.0.0.1:${await listen(site)}/`;
  const gate = await openGate({ allow: [new URL(url).host] });
  const open = (proxy) => renderPages({ urls: [url], homeUrl: null, browser: resolveBrowser(), proxy });
  try {
    const [page] = await open({ server: gate.url, bypass: ['<-loopback>'] });
    assert.equal(page.views.desktop.navError, null, 'the site itself loads');
    assert.deepEqual([...hits], []);
    // The same page without the gate reaches all of them, so the check above means something.
    await open(null);
    assert.deepEqual([...hits].sort(), ['/fetch', '/frame', '/img', '/socket', 'webrtc']);
  } finally {
    await gate.close();
    for (const s of [secret, site]) (s.closeAllConnections(), s.close());
    udp.close();
  }
});

test('the gate closes at its download limit', async () => {
  const site = http.createServer((req, res) => res.end('x'.repeat(50_000)));
  const port = await listen(site);
  const gate = await openGate({ allow: [`127.0.0.1:${port}`], maxBytes: 80_000 });
  try {
    const fetcher = createFetcher({ send: proxiedSend(gate.url) });
    assert.equal((await fetcher.get(`http://127.0.0.1:${port}/a`)).status, 200);
    await fetcher.get(`http://127.0.0.1:${port}/b`);
    assert.equal(gate.state.full, true);
    assert.equal((await fetcher.get(`http://127.0.0.1:${port}/c`)).status, 0);
  } finally {
    await gate.close();
    site.close();
  }
});

test('typed addresses', () => {
  const href = (v) => readAddress(v, 'new').url?.href;
  assert.equal(href(' www.example.com '), 'https://www.example.com/');
  assert.equal(href('http://example.com/shop#top'), 'http://example.com/shop');
  assert.equal(href('my-site.pages.dev'), 'https://my-site.pages.dev/');
  assert.equal(href('münchen.de'), 'https://xn--mnchen-3ya.de/');
  for (const bad of ['', null, {}, 'localhost', '127.0.0.1', '10.0.0.10', '0x7f.1', '2130706433', '[::1]', 'file:///etc/passwd', 'ftp://example.com', 'https://a:b@example.com', 'my site.com', 'example.com:8080', `${'a'.repeat(400)}.com`]) {
    assert.ok(readAddress(bad, 'new').error, String(bad));
  }
});

test('visitors are told apart by IPv4 address or IPv6 /64', () => {
  assert.equal(visitorKey('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(visitorKey('2001:db8:1:2:3:4:5:6'), visitorKey('2001:0db8:1:2::9'));
  assert.notEqual(visitorKey('2001:db8:1:2::1'), visitorKey('2001:db8:1:3::1'));
});

let fx;
let app;
let base;
const post = (body, headers = {}) => fetch(`${base}/api/scans`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

async function finished(id) {
  const steps = new Set();
  for (let i = 0; i < 240; i++) {
    const s = await (await fetch(`${base}/api/scans/${id}`)).json();
    if (s.step) steps.add(s.step);
    if (s.state === 'done' || s.state === 'failed') return { ...s, steps };
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('the scan never finished');
}

before(async () => {
  fx = await startFixtures();
  app = await createApp({
    sandbox: false,
    perHour: 4,
    ipHeader: 'x-test-ip',
    allow: [fx.liveOrigin, fx.previewOrigin].map((o) => new URL(o).host),
    engine: { domain: 'www.example-studio.test', dnsFrom: path.join(here, 'fixtures', 'dns.json') },
    log: () => {},
  });
  base = `http://127.0.0.1:${await app.listen(0, '127.0.0.1')}`;
});
after(async () => {
  await app?.close();
  await fx?.close();
});

test('a scan of the practice sites finds all nine blockers and shows three, without the fixes', async () => {
  const res = await post({ old: fx.liveOrigin, new: fx.previewOrigin });
  assert.equal(res.status, 202);
  const { id } = await res.json();
  const s = await finished(id);
  assert.equal(s.state, 'done', s.error);
  assert.equal(s.result.blockers, 9);
  assert.deepEqual(s.result.top.map((f) => f.title), ["The contact form can't send", 'Analytics would stop at launch', 'Four old URLs return 404']);
  assert.deepEqual(s.result.notes, []);
  assert.deepEqual(Object.keys(s.result.top[0]).sort(), ['dayOne', 'problem', 'title']);
  assert.ok(!/Trailing slashes conflict|"fix"|"prompt"/.test(JSON.stringify(s)), 'the rest of the report stays on the server');
  const page = await fetch(`${base}/r/${id}`);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('x-robots-tag'), 'noindex');
});

test('a site that is down gives a reason, not a result', async () => {
  const down = http.createServer((req, res) => res.writeHead(503).end());
  const port = await listen(down);
  const second = await createApp({ sandbox: false, allow: [`127.0.0.1:${port}`, new URL(fx.previewOrigin).host], log: () => {} });
  const at = `http://127.0.0.1:${await second.listen(0, '127.0.0.1')}`;
  try {
    const res = await fetch(`${at}/api/scans`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ old: `http://127.0.0.1:${port}`, new: fx.previewOrigin }) });
    const { id } = await res.json();
    let s;
    do {
      await new Promise((r) => setTimeout(r, 200));
      s = await (await fetch(`${at}/api/scans/${id}`)).json();
    } while (!['done', 'failed'].includes(s.state));
    assert.equal(s.state, 'failed');
    assert.match(s.error, /^The current site \(127\.0\.0\.1:\d+\) answered with an error \(503\)/);
  } finally {
    await second.close();
    down.close();
  }
});

test('a scan past its time limit is stopped', async () => {
  const slow = http.createServer(() => {});
  const port = await listen(slow);
  const second = await createApp({ sandbox: false, timeoutMs: 1500, allow: [`127.0.0.1:${port}`, new URL(fx.previewOrigin).host], log: () => {} });
  const at = `http://127.0.0.1:${await second.listen(0, '127.0.0.1')}`;
  try {
    const { id } = await (await fetch(`${at}/api/scans`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ old: `http://127.0.0.1:${port}`, new: fx.previewOrigin }) })).json();
    await new Promise((r) => setTimeout(r, 2500));
    const s = await (await fetch(`${at}/api/scans/${id}`)).json();
    assert.equal(s.state, 'failed');
    assert.match(s.error, /took too long/);
  } finally {
    await second.close();
    slow.closeAllConnections();
    slow.close();
  }
});

test('bad requests are turned away', async () => {
  const same = await post({ old: fx.liveOrigin, new: `${fx.liveOrigin}/about` });
  assert.equal(same.status, 400);
  assert.match((await same.json()).error, /same site/);
  assert.equal((await post({ old: 'http://localhost', new: 'example.com' })).status, 400);
  assert.equal((await post({}, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await fetch(`${base}/api/scans`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'x'.repeat(9000) })).status, 400);
  assert.equal((await fetch(`${base}/api/scans/AAAAAAAAAAAAAAAA`)).status, 404);
  assert.equal((await fetch(`${base}/..%2fserver.js`)).status, 404);
  assert.match((await fetch(base)).headers.get('content-security-policy'), /script-src 'self'/);
});

test('one visitor gets a set number of scans an hour, and the queue has an end', async () => {
  // Hosts that can't exist, so each scan ends at the first lookup.
  const go = (ip) => post({ old: 'old.invalid', new: 'new.invalid' }, { 'x-test-ip': ip });
  for (let i = 0; i < 4; i++) assert.equal((await go('198.51.100.1')).status, 202);
  const over = await go('198.51.100.1');
  assert.equal(over.status, 429);
  assert.match((await over.json()).error, /Try again in \d+ minutes/);
  const codes = [];
  for (let i = 0; i < 14; i++) codes.push((await go(`198.51.100.${10 + i}`)).status);
  assert.ok(codes.includes(503), codes.join());
});
