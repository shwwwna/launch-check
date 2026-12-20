// Crawls one site: robots.txt, sitemaps, then pages breadth-first from the homepage, sitemap and extra paths.
import { parseRobots } from './robots.js';
import { loadSitemaps } from './sitemap.js';
import { extractFacts } from './html.js';
import { detectPlatform, detectHosting } from './platforms.js';
import { isAssetPath, toUrl } from './util/url.js';

const KEEP_HEADERS = ['content-type', 'x-robots-tag', 'cache-control', 'server', 'cf-ray', 'x-vercel-id', 'x-nf-request-id', 'x-powered-by', 'content-length', 'strict-transport-security'];

const pick = (h = {}) => Object.fromEntries(KEEP_HEADERS.filter((k) => h[k] != null).map((k) => [k, h[k]]));

export async function crawlSite({ label, start, fetcher, productionHosts = new Set(), maxPages = 500, extraPaths = [], onProgress = () => {} }) {
  const startUrl = new URL(start);
  const site = {
    label,
    start: startUrl.href,
    origin: startUrl.origin,
    hosts: new Set([startUrl.host]),
    pages: new Map(),
    robots: { status: 0, text: '', parsed: parseRobots('') },
    sitemap: { sitemaps: [], urls: [] },
    error: null,
    home: null,
    platform: null,
    hosting: null,
    notFound: null,
    toSite: () => null,
  };

  const home = await fetcher.get(startUrl.href);
  if (!home.status || [401, 403].includes(home.status) || home.status >= 500) {
    const why = home.status === 401 ? ' (password protected)' : home.status === 403 ? ' (forbidden, maybe bot protection)' : '';
    site.error = home.status ? `${home.status}${why} from ${startUrl.href}` : `${home.error || 'no response'} from ${startUrl.href}`;
    return site;
  }

  const origin = new URL(home.finalUrl).origin;
  site.origin = origin;
  site.hosts.add(new URL(origin).host);
  const isSite = (host) => site.hosts.has(host) || productionHosts.has(host);
  // Any URL on this site's hosts or the production hosts, rewritten onto this site's origin.
  site.toSite = (value) => {
    const u = toUrl(value);
    if (!u || !/^https?:$/.test(u.protocol) || !isSite(u.host)) return null;
    return origin + u.pathname + u.search;
  };

  const rr = await fetcher.get(`${origin}/robots.txt`);
  const robotsText = rr.status === 200 && !/<html[\s>]/i.test(rr.body || '') ? rr.body || '' : '';
  site.robots = { status: rr.status, text: robotsText.slice(0, 5000), parsed: parseRobots(robotsText) };
  site.sitemap = await loadSitemaps({ origin, robots: site.robots.parsed, fetcher, mapUrl: (u) => site.toSite(u) || u });

  const queue = [];
  const enqueue = (url, via) => {
    if (!url) return;
    let rec = site.pages.get(url);
    if (!rec) {
      if (site.pages.size >= maxPages) return;
      rec = { url, via: new Set() };
      site.pages.set(url, rec);
      queue.push(rec);
    }
    rec.via.add(via);
  };

  const homeKey = site.toSite(startUrl.href);
  enqueue(homeKey, 'home');
  for (const u of site.sitemap.urls) enqueue(site.toSite(u), 'sitemap');
  for (const p of extraPaths) enqueue(site.toSite(new URL(p, origin).href), 'list');

  while (queue.length) {
    const wave = queue.splice(0);
    await Promise.all(
      wave.map(async (rec) => {
        const r = await fetcher.get(rec.url);
        rec.status = r.status;
        rec.chain = r.chain;
        rec.finalUrl = r.finalUrl;
        rec.error = r.error || null;
        rec.headers = pick(r.headers);
        rec.contentType = r.contentType || '';
        if (r.status === 200 && /html/i.test(rec.contentType) && r.body) {
          rec.facts = extractFacts(r.body, r.finalUrl);
          for (const link of rec.facts.links) {
            const s = link.href && site.toSite(link.href);
            if (s && !isAssetPath(new URL(s).pathname)) enqueue(s, 'link');
          }
        }
        onProgress(site.pages.size);
      }),
    );
  }

  site.home = site.pages.get(homeKey) || null;
  site.platform = detectPlatform(site.home?.facts, home.headers);
  site.hosting = detectHosting(home.headers, new URL(origin).host);

  const probeUrl = `${origin}/launch-check-missing-${Math.random().toString(36).slice(2, 10)}`;
  const nf = await fetcher.get(probeUrl);
  site.notFound = { url: probeUrl, status: nf.status, chain: nf.chain, finalUrl: nf.finalUrl, bytes: (nf.body || '').length, html: /html/i.test(nf.contentType || '') };
  return site;
}

// Pages that returned 200 HTML, one per final URL.
export function htmlPages(site) {
  if (!site || site.error) return [];
  const seen = new Set();
  const out = [];
  for (const rec of site.pages.values()) {
    if (!rec.facts || rec.status !== 200 || seen.has(rec.finalUrl)) continue;
    seen.add(rec.finalUrl);
    out.push(rec);
  }
  return out;
}
