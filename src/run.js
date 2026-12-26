// One launch check: crawl both sites, render key pages, Lighthouse, DNS, then every check, sorted into a plan.
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { createFetcher } from './http.js';
import { crawlSite, htmlPages } from './crawl.js';
import { renderPages } from './render.js';
import { runLighthouse } from './lighthouse.js';
import { collectDns } from './dns.js';
import { resolveBrowser } from './browser.js';
import { sortFindings } from './findings.js';
import { coverage, NEEDS_A_PERSON, launchDay } from './checklist.js';
import { bareHost, pathOf, toUrl } from './util/url.js';
import { stackOf } from './checks/stack.js';
import { checkParity } from './checks/parity.js';
import { checkUrls } from './checks/urls.js';
import { checkIndexing } from './checks/indexing.js';
import { checkTracking } from './checks/tracking.js';
import { checkForms } from './checks/forms.js';
import { checkAssets } from './checks/assets.js';
import { checkContent } from './checks/content.js';
import { checkRender } from './checks/render.js';
import { checkDns } from './checks/dns.js';
import { checkLighthouse } from './checks/lighthouse.js';

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
export const VERSION = pkg.version;

const CHECKS = [
  ['parity', checkParity],
  ['urls', checkUrls],
  ['indexing', checkIndexing],
  ['tracking', checkTracking],
  ['forms', checkForms],
  ['assets', checkAssets],
  ['content', checkContent],
  ['render', checkRender],
  ['dns', checkDns],
  ['lighthouse', checkLighthouse],
];

// One URL or path per line; # starts a comment. Full URLs are reduced to their path.
export async function readUrlList(file) {
  const text = await readFile(file, 'utf8');
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim().split(/[\s,]+/)[0];
    if (!line) continue;
    const u = toUrl(line, 'http://placeholder.invalid');
    if (u) out.push(u.pathname + u.search);
  }
  return [...new Set(out)];
}

const firstSegment = (url) => pathOf(url).split('/').filter(Boolean)[0] || '';

// Homepage, then the pages its header and footer link to, then one page per section.
export function pickRenderPages(site, max) {
  const out = [];
  const push = (url) => {
    if (url && !out.includes(url) && out.length < max) out.push(url);
  };
  push(site.home?.finalUrl);
  for (const l of site.home?.facts?.links || []) {
    if (!l.chrome || !l.href) continue;
    const key = site.toSite(l.href);
    const rec = key && site.pages.get(key);
    if (rec?.status === 200 && rec.facts) push(rec.finalUrl);
  }
  const seen = new Set(out.map(firstSegment));
  const pages = htmlPages(site).sort((a, b) => pathOf(a.finalUrl).split('/').length - pathOf(b.finalUrl).split('/').length || a.finalUrl.localeCompare(b.finalUrl));
  for (const p of pages) {
    const s = firstSegment(p.finalUrl);
    if (seen.has(s)) continue;
    seen.add(s);
    push(p.finalUrl);
  }
  return out;
}

export async function runCheck(opts) {
  const {
    preview: previewUrl,
    live: liveUrl = null,
    domain: domainOpt = null,
    urls = [],
    outDir = null,
    maxPages = 500,
    render: renderCount = 6,
    lighthouse: lighthouseOn = true,
    budget = 80,
    dnsFrom = null,
    dns: dnsOn = true,
    chrome = null,
    concurrency = 6,
    external = false,
    proxy = null,
    sandbox = false,
    maxBody = undefined,
    now = new Date(),
    log = () => {},
  } = opts;
  const started = Date.now();
  const fetcher = createFetcher({ concurrency, proxy, maxBody });
  const errors = [];
  const notes = [];

  const productionHosts = new Set();
  if (domainOpt) {
    const apex = bareHost(domainOpt.replace(/^https?:\/\//, '').split('/')[0]);
    productionHosts.add(apex);
    productionHosts.add(`www.${apex}`);
  }

  // Live site first: its URLs are the ones that must keep working.
  let live = null;
  if (liveUrl) {
    log(`Crawling the live site: ${liveUrl}`, { step: 'live', n: 0 });
    const liveHost = new URL(liveUrl).host;
    productionHosts.add(liveHost);
    live = await crawlSite({ label: 'live', start: liveUrl, fetcher, productionHosts, maxPages, extraPaths: urls, onProgress: (n) => log(`  live: ${n} URLs`, { progress: true, step: 'live', n }) });
    for (const h of live.hosts) productionHosts.add(h);
    if (live.error) errors.push(`Live site: ${live.error}`);
  }
  if (!productionHosts.size) productionHosts.add(new URL(previewUrl).host);

  log(liveUrl ? `Crawling the preview: ${previewUrl}` : `Crawling ${previewUrl}`, { step: 'preview', n: 0 });
  const preview = await crawlSite({ label: 'preview', start: previewUrl, fetcher, productionHosts, maxPages, extraPaths: liveUrl ? [] : urls, onProgress: (n) => log(`  preview: ${n} URLs`, { progress: true, step: 'preview', n }) });
  if (preview.error) throw new Error(`Couldn't load the preview: ${preview.error}`);

  const browser = resolveBrowser(chrome);
  let render = null;
  if (renderCount > 0) {
    const pages = pickRenderPages(preview, renderCount);
    log(`Rendering ${pages.length} pages in Chromium`, { step: 'render', n: 0 });
    try {
      render = await renderPages({ urls: pages, homeUrl: preview.home?.finalUrl, outDir, browser, ...(proxy ? { proxy: { server: proxy, bypass: ['<-loopback>'] } } : {}), sandbox, onProgress: (n) => log(`  rendered ${n}/${pages.length}`, { progress: true, step: 'render', n }) });
    } catch (e) {
      errors.push(`Rendering failed: ${String(e.message || e).split('\n')[0]}`);
    }
  }

  let lighthouse = null;
  if (lighthouseOn) {
    const target = preview.home?.finalUrl || preview.origin;
    lighthouse = {};
    for (const formFactor of ['mobile', 'desktop']) {
      log(`Lighthouse (${formFactor}) on ${target}`);
      try {
        lighthouse[formFactor] = await runLighthouse(target, { formFactor, executablePath: browser.executablePath });
      } catch (e) {
        lighthouse[formFactor] = { error: String(e.message || e).split('\n')[0] };
        errors.push(`Lighthouse ${formFactor} failed: ${lighthouse[formFactor].error}`);
      }
    }
  }

  let dns = null;
  const domain = domainOpt ? bareHost(domainOpt.replace(/^https?:\/\//, '').split('/')[0]) : live && !live.error ? bareHost(new URL(live.origin).host) : null;
  if (dnsOn && domain) {
    log(`DNS for ${domain}${dnsFrom ? ` (from ${dnsFrom})` : ''}`);
    try {
      dns = await collectDns(domain, { fromFile: dnsFrom });
    } catch (e) {
      dns = { ok: false, error: String(e.message || e) };
    }
    if (!dns.ok) notes.push(`DNS wasn't checked: ${dns.error}. Re-run on a normal connection, or pass --dns-from with a records file.`);
  }

  // The real domain the new site will be served on: the live site's origin, unless --domain names another one.
  const domainHost = domainOpt ? domainOpt.replace(/^https?:\/\//, '').split('/')[0].toLowerCase() : null;
  const liveOk = live && !live.error;
  let productionOrigin;
  if (liveOk && (!domainHost || bareHost(new URL(live.origin).host) === bareHost(domainHost))) productionOrigin = live.origin;
  else if (domainHost) productionOrigin = `https://${domainHost}`;
  else productionOrigin = liveOk ? live.origin : preview.origin;
  const productionHost = new URL(productionOrigin).host;

  const ctx = {
    live,
    preview,
    productionOrigin,
    productionHost,
    oldUrls: urls,
    fetcher,
    productionHosts,
    migrating: Boolean(live && !live.error),
    dns,
    render,
    lighthouse,
    domain,
    domainInput: domainOpt,
    now,
    options: { budget, external },
    findingsSoFar: [],
  };
  const passes = [];
  const data = {};
  for (const [name, fn] of CHECKS) {
    log(`Checking: ${name}`, { progress: true, step: 'checks' });
    try {
      const res = await fn(ctx);
      ctx.findingsSoFar.push(...res.findings);
      passes.push(...(res.passes || []).map((text) => ({ check: name, text })));
      data[name] = res.data ?? null;
      if (name === 'indexing') ctx.indexing = res.data;
    } catch (e) {
      errors.push(`The ${name} check failed: ${e.stack?.split('\n').slice(0, 2).join(' ') || e}`);
    }
  }
  const findings = sortFindings(ctx.findingsSoFar);

  const ran = { crawl: true, live: Boolean(live && !live.error), render: Boolean(render), lighthouse: Boolean(lighthouse && (lighthouse.mobile?.scores || lighthouse.desktop?.scores)), dns: Boolean(dns?.ok) };
  const stack = stackOf(ctx);
  const previewHost = new URL(preview.origin).host;
  let screenshots = [];
  for (const r of render || []) {
    for (const [name, v] of Object.entries(r.views)) if (v.shot) screenshots.push({ name, file: v.shot, url: r.url });
  }
  // A dark-mode shot identical to the light one only says the site has no dark mode: keep one sentence, not the file.
  const sameInDark = [];
  for (const dark of screenshots.filter((x) => x.name.endsWith('-dark'))) {
    const light = screenshots.find((x) => x.name === dark.name.replace(/-dark$/, ''));
    if (!light || !opts.outDir) continue;
    try {
      const [a, b] = await Promise.all([readFile(path.join(opts.outDir, light.file)), readFile(path.join(opts.outDir, dark.file))]);
      if (a.equals(b)) {
        sameInDark.push(light.name);
        await rm(path.join(opts.outDir, dark.file), { force: true });
      }
    } catch {
      // keep both
    }
  }
  screenshots = screenshots.filter((x) => !(x.name.endsWith('-dark') && sameInDark.includes(x.name.replace(/-dark$/, ''))));

  return {
    meta: {
      version: VERSION,
      previewUrl,
      liveUrl,
      domain,
      previewOrigin: preview.origin,
      liveOrigin: live?.origin || null,
      previewHost,
      liveHost: liveOk ? new URL(live.origin).host : null,
      productionHost,
      productionOrigin,
      previewPlatform: preview.platform,
      previewHosting: preview.hosting,
      livePlatform: live?.platform || null,
      liveHosting: live?.hosting || null,
      stack,
      migrating: ctx.migrating,
      distinctPreview: !productionHosts.has(previewHost),
      startedAt: new Date(started).toISOString(),
      date: now.toISOString().slice(0, 10),
      durationMs: Date.now() - started,
      requests: fetcher.requests,
      pages: { live: htmlPages(live).length, preview: htmlPages(preview).length },
      urlsCrawled: { live: live?.pages.size || 0, preview: preview.pages.size },
      extraUrls: urls.length,
      rendered: (render || []).map((r) => pathOf(r.url)),
      budget,
      ran,
    },
    findings,
    passes,
    data,
    screenshots,
    sameInDark,
    errors,
    notes,
    checklist: coverage(findings, ran, data),
    needsPerson: NEEDS_A_PERSON,
    launchDay: launchDay({
      stack,
      dnsData: data.dns && !data.dns.error ? data.dns : null,
      livePlatform: live?.platform && live.platform !== preview.platform ? live.platform : null,
      productionHost,
      previewHost: !productionHosts.has(previewHost) ? previewHost : null,
      hasOldUrls: Boolean(data.parity?.oldCount),
      hasForms: Boolean(data.forms?.forms?.length),
      hasTracking: Boolean(data.tracking?.live?.length || data.tracking?.preview?.length),
    }),
  };
}
