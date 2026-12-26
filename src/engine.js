// One launch check: crawl both sites, render key pages, Lighthouse, DNS, then every check, sorted into a plan.
// Nothing here needs Node: run.js adds what it takes to run on a computer, web/cloudflare/scan.js on Cloudflare.
import { crawlSite, htmlPages } from './crawl.js';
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

// tools: { version, fetcher, renderPages, runLighthouse, collectDns }. Leave one of the last three out to skip that step.
export async function checkSites(opts, { version, fetcher, renderPages, runLighthouse, collectDns }) {
  const {
    preview: previewUrl,
    live: liveUrl = null,
    domain: domainOpt = null,
    urls = [],
    maxPages = 500,
    render: renderCount = 6,
    budget = 80,
    dnsFrom = null,
    external = false,
    now = new Date(),
    log = () => {},
  } = opts;
  const started = Date.now();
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

  let render = null;
  if (renderPages && renderCount > 0) {
    const pages = pickRenderPages(preview, renderCount);
    log(`Rendering ${pages.length} pages in Chromium`, { step: 'render', n: 0 });
    try {
      render = await renderPages({ urls: pages, homeUrl: preview.home?.finalUrl, onProgress: (n) => log(`  rendered ${n}/${pages.length}`, { progress: true, step: 'render', n }) });
      // The checks would read Chromium's own error page as the site's, so a site it can't reach counts as not rendered.
      const views = render.flatMap((r) => Object.values(r.views));
      if (!views.some((v) => !/net::ERR/.test(v.navError || ''))) throw new Error(views[0]?.navError || 'no page was opened');
    } catch (e) {
      render = null;
      errors.push(`Rendering failed: ${String(e.message || e).split('\n')[0]}`);
    }
  }

  let lighthouse = null;
  if (runLighthouse) {
    const target = preview.home?.finalUrl || preview.origin;
    lighthouse = {};
    for (const formFactor of ['mobile', 'desktop']) {
      log(`Lighthouse (${formFactor}) on ${target}`);
      try {
        lighthouse[formFactor] = await runLighthouse(target, { formFactor });
      } catch (e) {
        lighthouse[formFactor] = { error: String(e.message || e).split('\n')[0] };
        errors.push(`Lighthouse ${formFactor} failed: ${lighthouse[formFactor].error}`);
      }
    }
  }

  let dns = null;
  const domain = domainOpt ? bareHost(domainOpt.replace(/^https?:\/\//, '').split('/')[0]) : live && !live.error ? bareHost(new URL(live.origin).host) : null;
  if (collectDns && domain) {
    log(`DNS for ${domain}${dnsFrom ? ` (from ${dnsFrom})` : ''}`);
    try {
      dns = await collectDns(domain);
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
  const screenshots = [];
  for (const r of render || []) {
    for (const [name, v] of Object.entries(r.views)) if (v.shot) screenshots.push({ name, file: v.shot, url: r.url });
  }

  return {
    meta: {
      version,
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
    sameInDark: [],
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
