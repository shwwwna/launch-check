// End to end: run launch-check against the two practice sites and check it finds every planted problem,
// and nothing it shouldn't. Needs Chromium (render step). Lighthouse runs only with LC_TEST_LIGHTHOUSE=1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startFixtures } from './fixture-server.js';
import { PLANTED } from './fixtures/sites.js';
import { runCheck } from '../src/run.js';
import { writeReports } from '../src/report/index.js';
import { main } from '../src/cli.js';
import { stripSlash } from '../src/util/url.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dnsFile = path.join(here, 'fixtures', 'dns.json');
const withLighthouse = process.env.LC_TEST_LIGHTHOUSE === '1';

let fx;
let result;
let outDir;
let files;

before(async () => {
  fx = await startFixtures();
  outDir = await mkdtemp(path.join(os.tmpdir(), 'launch-check-e2e-'));
  result = await runCheck({
    preview: `${fx.previewOrigin}/`,
    live: `${fx.liveOrigin}/`,
    domain: 'www.example-studio.test',
    dnsFrom: dnsFile,
    lighthouse: withLighthouse,
    render: 6,
    outDir,
    log: () => {},
  });
  files = await writeReports(result, outDir);
});

after(async () => {
  await fx?.close();
  if (outDir) await rm(outDir, { recursive: true, force: true });
});

const ids = (sev) => result.findings.filter((f) => f.severity === sev).map((f) => f.id);

test('the run completes without errors', () => {
  assert.deepEqual(result.errors, []);
  assert.equal(result.meta.migrating, true);
  assert.equal(result.meta.productionHost, 'www.example-studio.test');
  assert.equal(result.meta.rendered.length, 6);
});

for (const sev of ['P0', 'P1', 'P2']) {
  test(`every planted ${sev} is found at ${sev}`, () => {
    const found = ids(sev);
    const missing = PLANTED[sev].filter((id) => !found.includes(id));
    assert.deepEqual(missing, [], `${sev} not found: ${missing.join(', ')}`);
  });
}

test('nothing is reported that was not planted', () => {
  const unplanted = result.findings.filter((f) => !f.id.startsWith('lh-') && !PLANTED[f.severity].includes(f.id));
  assert.deepEqual(
    unplanted.map((f) => `${f.ref} ${f.id}: ${f.title}`),
    [],
  );
});

test('P0s are ordered with day-one losses first', () => {
  const p0 = ids('P0');
  assert.deepEqual(p0.slice(0, 3), ['form-cant-send', 'tracking-missing', 'old-urls-404']);
  const refs = result.findings.filter((f) => f.severity === 'P0').map((f) => f.ref);
  assert.deepEqual(refs, p0.map((_, i) => `P0.${i + 1}`));
});

test('old URLs: exactly the removed pages are 404, working redirects are not flagged', () => {
  const missing = result.data.parity.results.filter((r) => r.verdict === 'missing').map((r) => r.path).sort();
  assert.deepEqual(missing, ['/post/five-landing-page-mistakes', '/post/webflow-vs-wordpress', '/post/why-your-clinic-needs-a-faster-site', '/services/healthcare']);
  const verdict = (p) => result.data.parity.results.find((r) => r.path === p)?.verdict;
  assert.equal(verdict('/services/websites'), 'redirect');
  assert.notEqual(verdict('/post/our-2025-year-in-review'), 'missing');
  assert.equal(verdict('/team'), 'temporary');
  assert.equal(verdict('/portfolio'), 'chain');
});

test('redirect suggestions match the renamed posts and skip the page with no match', () => {
  const lines = result.data.parity.redirectLines.map((l) => l.split(/\s+/));
  const target = (from) => lines.find(([f]) => f === from)?.[1];
  assert.equal(stripSlash(target('/post/five-landing-page-mistakes')), '/post/landing-page-mistakes');
  assert.equal(stripSlash(target('/post/webflow-vs-wordpress')), '/post/webflow-vs-wordpress-2026');
  assert.equal(stripSlash(target('/post/why-your-clinic-needs-a-faster-site')), '/post/clinic-site-speed');
  assert.equal(target('/services/healthcare'), undefined);
  for (const [, to, code] of lines) {
    assert.equal(code, '301');
    assert.ok(!to.endsWith('/'), `suggestions follow the live site's URL form: ${to}`);
  }
});

test('the decoy problems are not reported', () => {
  assert.ok(!result.findings.some((f) => f.id === 'form-no-spam'), 'the form has a honeypot');
  assert.ok(!result.findings.some((f) => f.id === 'sitemap-missing'));
  assert.ok(!result.findings.some((f) => f.id === 'form-labels'), 'honeypot fields need no label');
  const names = result.findings.find((f) => f.id === 'image-names');
  assert.deepEqual(names.evidence.rows.map((r) => r[0]), ['IMG_4821.png'], 'Webflow asset names are not camera defaults');
  const placeholderLinks = result.findings.find((f) => f.id === 'links-placeholder');
  assert.ok(!/Menu/.test(JSON.stringify(placeholderLinks)), 'menu toggles are not dead links');
});

test('every P0 and P1 has a prompt ending in a check, or says why not', () => {
  for (const f of result.findings.filter((x) => x.severity !== 'P2')) {
    if (f.prompt) assert.match(f.prompt, /\n\nVerify: /, `${f.ref} ${f.id}`);
    else assert.ok(f.promptNote, `${f.ref} ${f.id} has neither a prompt nor a note`);
  }
});

test('wording follows the launch plan: number words in titles, sentences after the colon start lowercase', () => {
  for (const f of result.findings) {
    // A host name can start with a digit (the test preview runs on 127.0.0.1); counts can't.
    const title = f.title.replace(result.meta.previewHost, 'HOST');
    assert.ok(!/^\d/.test(title), `title starts with a digit: ${f.title}`);
    if (f.fix) assert.ok(!/^[A-Z][a-z]/.test(f.fix) || /^(GTM|GA4|Elfsight|Webflow|Cloudflare|Astro)\b/.test(f.fix), `fix starts uppercase: ${f.fix}`);
    for (const text of [f.title, f.problem, f.fix, f.prompt || '']) {
      assert.ok(!/\bundefined\b|\bNaN\b|\[object Object\]|\bnull\b/.test(text), `${f.id}: ${text}`);
    }
  }
});

test('preview and live hosts never leak into the production domain', () => {
  const canonical = result.findings.find((f) => f.id === 'canonical-preview-host');
  assert.match(canonical.prompt, /http:\/\/www\.example-studio\.test|https:\/\/www\.example-studio\.test/);
  const steps = [...result.launchDay.switch, ...result.launchDay.after].join('\n');
  assert.match(steps, /www\.example-studio\.test and example-studio\.test/);
  assert.ok(!steps.includes(new URL(fx.liveOrigin).host), 'launch steps name the real domain, not the live test host');
});

test('reports are written', async () => {
  const md = await readFile(files.md, 'utf8');
  assert.match(md, /^# www\.example-studio\.test rebuild: launch fix plan/);
  assert.match(md, /The Astro rebuild can replace the Webflow site once nine P0 items are fixed\./);
  assert.match(md, /## P0: fix before the DNS switch\n\nNine items\. P0\.1 to P0\.3 lose leads, data or rankings on day one/);
  assert.ok(!/undefined|\[object Object\]/.test(md));
  const html = await readFile(files.html, 'utf8');
  assert.match(html, /^<!DOCTYPE html>/i);
  assert.match(html, /<title>[^<]*www\.example-studio\.test/);
  const json = JSON.parse(await readFile(files.json, 'utf8'));
  assert.equal(json.findings.length, result.findings.length);
  const redirects = (await readFile(files.redirects, 'utf8')).split('\n').filter((l) => l && !l.startsWith('#'));
  assert.equal(redirects.length, 3);
  const oldUrls = (await readFile(files.oldUrls, 'utf8')).split('\n').filter((l) => l && !l.startsWith('#'));
  assert.equal(oldUrls.length, result.data.parity.oldCount);
  assert.ok(oldUrls.includes('/services/healthcare'));
});

if (withLighthouse) {
  test('Lighthouse scores are in the summary', () => {
    assert.ok(result.data.lighthouse?.table?.length >= 4);
    assert.ok(typeof result.data.lighthouse.table[0].mobile === 'number');
  });
}

test('CLI: exit codes and JSON output', async () => {
  const sink = () => {
    let text = '';
    return { write: (s) => (text += s), get text() { return text; }, isTTY: false };
  };
  const help = sink();
  assert.equal(await main(['--help'], { stdout: help, stderr: sink() }), 0);
  assert.match(help.text, /launch-check/);
  const err = sink();
  assert.equal(await main([], { stdout: sink(), stderr: err }), 2);
  assert.match(err.text, /one URL/);

  const cliOut = await mkdtemp(path.join(os.tmpdir(), 'launch-check-cli-'));
  try {
    const out = sink();
    const code = await main(
      [`${fx.previewOrigin}/`, '--live', `${fx.liveOrigin}/`, '--domain', 'www.example-studio.test', '--dns-from', dnsFile, '--no-render', '--no-lighthouse', '--json', '-q', '--out', cliOut],
      { stdout: out, stderr: sink() },
    );
    assert.equal(code, 1, 'P0 findings make the exit code 1');
    const json = JSON.parse(out.text);
    assert.ok(json.findings.some((f) => f.id === 'form-cant-send'));
    const none = await main(
      [`${fx.previewOrigin}/`, '--live', `${fx.liveOrigin}/`, '--no-render', '--no-lighthouse', '--no-dns', '-q', '--fail-on', 'none', '--out', cliOut],
      { stdout: sink(), stderr: sink() },
    );
    assert.equal(none, 0);
  } finally {
    await rm(cliOut, { recursive: true, force: true });
  }
});
