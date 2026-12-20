// Unit tests for the parsers and helpers the checks rely on. No network, no browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseRobots, isAllowed } from '../src/robots.js';
import { parseSitemap } from '../src/sitemap.js';
import { suggestTarget } from '../src/util/similarity.js';
import { extractTracking, trackingLabel } from '../src/tracking.js';
import { normalize, slashStyle, slashTwins, stripSlash, isAssetPath, bareHost, rebase, majority } from '../src/util/url.js';
import { formService } from '../src/checks/forms.js';
import { imageStem } from '../src/checks/assets.js';
import { collectDns, dnsNames } from '../src/dns.js';
import { dnsRows } from '../src/checks/dns.js';
import { platformOfIps, platformOfCname, nsProvider, webflowSiteIdOf, platformOfAssetHost } from '../src/platforms.js';
import { extractFacts } from '../src/html.js';
import { countTitle, countWord, listText, listOr, pageName, wherePages, sortFindings, finding } from '../src/findings.js';
import { coverage } from '../src/checklist.js';

const here = path.dirname(fileURLToPath(import.meta.url));

test('robots.txt: longest match wins, Allow wins ties, groups by agent', () => {
  const r = parseRobots(`User-agent: *\nDisallow: /private\nAllow: /private/ok\n\nUser-agent: Googlebot\nUser-agent: Bingbot\nDisallow: /\n\nSitemap: https://x.test/sitemap.xml`);
  assert.deepEqual(r.sitemaps, ['https://x.test/sitemap.xml']);
  assert.equal(r.groups.length, 2);
  assert.deepEqual(r.groups[1].agents, ['googlebot', 'bingbot']);
  assert.equal(isAllowed(r, '/anything', 'googlebot'), false);
  assert.equal(isAllowed(r, '/private/page', 'otherbot'), false);
  assert.equal(isAllowed(r, '/private/ok/page', 'otherbot'), true);
  assert.equal(isAllowed(r, '/public', 'otherbot'), true);
  assert.equal(isAllowed(parseRobots(''), '/', 'googlebot'), true);
});

test('robots.txt: wildcards and end anchors', () => {
  const r = parseRobots('User-agent: *\nDisallow: /*.pdf$\nDisallow: /search*');
  assert.equal(isAllowed(r, '/files/a.pdf'), false);
  assert.equal(isAllowed(r, '/files/a.pdf?x=1'), true);
  assert.equal(isAllowed(r, '/searching'), false);
});

test('sitemap: urlset, index, CDATA and entities', () => {
  const urlset = parseSitemap('<?xml version="1.0"?><urlset><url><loc> https://x.test/a </loc></url><url><loc><![CDATA[https://x.test/b?x=1&amp;y=2]]></loc></url></urlset>');
  assert.equal(urlset.type, 'urlset');
  assert.deepEqual(urlset.locs, ['https://x.test/a', 'https://x.test/b?x=1&y=2']);
  const index = parseSitemap('<sitemapindex><sitemap><loc>https://x.test/sitemap-0.xml</loc></sitemap></sitemapindex>');
  assert.equal(index.type, 'index');
  assert.deepEqual(index.locs, ['https://x.test/sitemap-0.xml']);
});

test('redirect suggestions: renamed slugs match, unrelated ones do not', () => {
  const pages = ['/post/landing-page-mistakes/', '/post/webflow-vs-wordpress-2026/', '/post/clinic-site-speed/', '/services/web-design/', '/services/astro/', '/work/', '/about/'];
  const a = suggestTarget('/post/five-landing-page-mistakes', pages);
  assert.equal(a.path, '/post/landing-page-mistakes/');
  assert.equal(a.confidence, 'high');
  const b = suggestTarget('/post/webflow-vs-wordpress', pages);
  assert.equal(b.path, '/post/webflow-vs-wordpress-2026/');
  assert.equal(b.confidence, 'high');
  const none = suggestTarget('/services/healthcare', pages);
  assert.ok(!none || none.confidence === 'section', `expected no close match, got ${JSON.stringify(none)}`);
  assert.equal(suggestTarget('/', pages), null);
});

test('tracking: GTM, GA4 and Meta Pixel from inline code, src and noscript', () => {
  const tags = extractTracking({
    inlineJs: "gtag('config', 'G-ABCDE12345'); fbq('init', '1234567890123456'); (window,document,'script','dataLayer','GTM-AB12CD');",
    scriptSrcs: ['https://www.googletagmanager.com/gtag/js?id=G-ABCDE12345'],
    html: '<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-AB12CD"></iframe></noscript>',
  });
  const ids = tags.map((t) => `${t.type}:${t.id}`).sort();
  assert.deepEqual(ids, ['ga4:G-ABCDE12345', 'gtm:GTM-AB12CD', 'meta-pixel:1234567890123456']);
  assert.equal(trackingLabel({ type: 'gtm', id: 'GTM-AB12CD' }), 'Google Tag Manager GTM-AB12CD');
  assert.deepEqual(extractTracking({ inlineJs: 'console.log("no tags")' }), []);
});

test('URL helpers', () => {
  assert.equal(normalize('/a?utm_source=x&id=2#top', 'https://x.test'), 'https://x.test/a?id=2');
  assert.equal(normalize('mailto:a@b.test', 'https://x.test'), null);
  assert.equal(slashStyle('/'), 'root');
  assert.equal(slashStyle('/work/'), 'slash');
  assert.equal(slashStyle('/work'), 'noslash');
  assert.equal(slashStyle('/work.html'), 'file');
  assert.equal(slashTwins('/work', '/work/'), true);
  assert.equal(slashTwins('/work', '/work'), false);
  assert.equal(stripSlash('/a/b//'), '/a/b');
  assert.equal(stripSlash('/'), '/');
  assert.equal(isAssetPath('/images/a.png'), true);
  assert.equal(isAssetPath('/about'), false);
  assert.equal(bareHost('WWW.Example.test'), 'example.test');
  assert.equal(rebase('https://a.test/x?y=1', 'https://b.test'), 'https://b.test/x?y=1');
  assert.equal(majority(['slash', 'slash', 'noslash']), 'slash');
});

test('form service: placeholder and real keys', () => {
  const web3 = (value) => formService({ action: 'https://api.web3forms.com/submit', inputs: [{ name: 'access_key', type: 'hidden', value }] });
  assert.equal(web3('[PLACEHOLDER: Web3Forms access key]').ok, false);
  assert.equal(web3('YOUR_ACCESS_KEY_HERE').ok, false);
  assert.equal(web3('').ok, false);
  assert.equal(web3('3f2504e0-4f89-41d3-9a0c-0305e82c3301').ok, true);
  assert.equal(web3('3f2504e0-4f89-41d3-9a0c-0305e82c3301').name, 'Web3Forms');
  const spree = (action) => formService({ action, inputs: [] });
  assert.equal(spree('https://formspree.io/f/xyzabcde').ok, true);
  assert.equal(spree('https://formspree.io/f/YOUR_FORM_ID').ok, false);
  assert.equal(formService({ action: '/contact', inputs: [{ name: 'email', type: 'email' }] }), null);
});

test('image names: platform prefixes and build hashes are not the name', () => {
  assert.equal(imageStem('https://cdn.prod.website-files.com/x/6a7b8c9d0e1f2a3b4c5d6e7f_clinic-1.jpg'), 'clinic-1');
  assert.equal(imageStem('https://x.test/6a7b8c9d0e1f2a3b4c5d6e7f_IMG_4821-p-500.jpg'), 'IMG_4821');
  assert.equal(imageStem('https://x.test/_astro/IMG_4821.Dk2s9xQa.png'), 'IMG_4821');
  assert.equal(imageStem('https://x.test/_image?href=%2F_astro%2FDSC_0012.Bx9k2LmQ.jpg&w=800'), 'DSC_0012');
  assert.equal(imageStem('https://x.test/harbour-clinic-reception.jpg'), 'harbour-clinic-reception');
});

test('DNS: records file, row listing and platform detection', async () => {
  const dns = await collectDns('www.example-studio.test', { fromFile: path.join(here, 'fixtures', 'dns.json') });
  assert.equal(dns.ok, true);
  assert.equal(dns.source, 'records file');
  assert.equal(dnsNames('www.example-studio.test').apex, 'example-studio.test');
  assert.deepEqual(dns.records.apex.A, ['198.202.211.1']);
  assert.deepEqual(dns.records.www.CNAME, ['cdn.webflow.com']);
  const rows = dnsRows(dns);
  assert.ok(rows.some(([name, type]) => name === 'example-studio.test' && type === 'MX'));
  assert.ok(rows.some(([name, type, value]) => name === 'www.example-studio.test' && type === 'CNAME' && value === 'cdn.webflow.com'));
  assert.equal(platformOfIps(['198.202.211.1'])?.platform, 'Webflow');
  assert.equal(platformOfCname(['cdn.webflow.com'])?.platform, 'Webflow');
  assert.equal(nsProvider(['ns1.siteground.net', 'ns2.siteground.net']), 'SiteGround');
  assert.equal(webflowSiteIdOf('https://cdn.prod.website-files.com/64a1b2c3d4e5f60718293a4b/abc_x.jpg'), '64a1b2c3d4e5f60718293a4b');
  assert.equal(platformOfAssetHost('cdn.prod.website-files.com'), 'Webflow');
});

test('page facts: canonical, noindex, placeholders, toggles and Webflow leftovers', () => {
  const facts = extractFacts(
    `<!DOCTYPE html><html lang="en" data-wf-site="64a1b2c3d4e5f60718293a4b"><head><title>About | Studio</title>
    <link rel="canonical" href="https://www.x.test/about"><meta name="robots" content="noindex, nofollow"></head>
    <body><h1>About</h1><p>We are a studio.</p><p>Lorem ipsum dolor sit amet.</p>
    <a href="#">LinkedIn</a><a href="#" class="w-nav-button">Menu</a><a href="/team">Team</a>
    <div data-w-id="abc" style="opacity:0">Hidden</div><img src="/a.png"><p>hello@x.test</p></body></html>`,
    'https://preview.test/about/',
  );
  assert.equal(facts.title, 'About | Studio');
  assert.equal(facts.canonical, 'https://www.x.test/about');
  assert.match(facts.robotsMeta, /noindex/);
  assert.equal(facts.h1s.length, 1);
  assert.ok(facts.placeholders.length >= 1);
  assert.match(facts.placeholders[0].context || facts.placeholders[0].text || JSON.stringify(facts.placeholders[0]), /Lorem/);
  const hash = facts.links.filter((l) => l.raw === '#');
  assert.equal(hash.length, 2);
  assert.equal(hash.find((l) => l.text === 'LinkedIn').toggle, false);
  assert.equal(hash.find((l) => l.text === 'Menu').toggle, true);
  assert.equal(facts.wfHidden, 1);
  assert.equal(facts.wfSite, '64a1b2c3d4e5f60718293a4b');
  assert.deepEqual(facts.unlinkedEmails, ['hello@x.test']);
  assert.equal(facts.images[0].alt, null);
});

test('report wording helpers', () => {
  assert.equal(countTitle(1, 'old URL'), 'One old URL');
  assert.equal(countTitle(15, 'old URL'), 'Fifteen old URLs');
  assert.equal(countTitle(23, 'old URL'), '23 old URLs');
  assert.equal(countWord(9, { lower: true }), 'nine');
  assert.equal(listText(['a', 'b', 'c']), 'a, b and c');
  assert.equal(listText(['a', 'b', 'c', 'd', 'e']), 'a, b, c and 2 more');
  assert.equal(listOr(['gtag.js', 'the Meta Pixel']), 'gtag.js or the Meta Pixel');
  assert.equal(pageName('/'), 'the homepage');
  assert.equal(wherePages(['https://x.test/a', 'https://x.test/b', 'https://x.test/c'], 3), 'on every page');
  assert.equal(wherePages(['https://x.test/a'], 5), 'on /a');
});

test('findings sort by priority, then rank, and get refs', () => {
  const list = sortFindings([
    finding({ id: 'title-duplicate', severity: 'P2', title: 'b' }),
    finding({ id: 'tracking-missing', severity: 'P0', title: 'a' }),
    finding({ id: 'form-cant-send', severity: 'P0', title: 'z' }),
    finding({ id: 'cache-short', severity: 'P1', title: 'c' }),
    finding({ id: 'links-broken', severity: 'P1', title: 'd' }),
  ]);
  assert.deepEqual(
    list.map((f) => `${f.ref} ${f.id}`),
    ['P0.1 form-cant-send', 'P0.2 tracking-missing', 'P1.1 cache-short', 'P1.2 links-broken', 'P2.1 title-duplicate'],
  );
  assert.throws(() => finding({ id: 'x' }));
});

test('checklist coverage: refs, skipped parts and consent wording', () => {
  const findings = sortFindings([finding({ id: 'widget-blank', severity: 'P0', title: 'w' }), finding({ id: 'webflow-ix-hidden', severity: 'P1', title: 'x' })]);
  const rows = coverage(findings, { render: true, lighthouse: false, dns: false, live: true }, { tracking: { preview: [], live: [], previewConsent: [] } });
  const row = (item) => rows.find((r) => r.item.startsWith(item)).result;
  assert.equal(row('Interactions and embeds work'), 'P0.1, P1.1');
  assert.equal(row('Lighthouse mobile'), 'Not run');
  assert.equal(row('Cookie banner'), 'No banner on either site');
  assert.equal(row('Analytics and Pixel firing'), 'No tags on either site');
  assert.equal(row('Favicon'), 'Passed');
});
