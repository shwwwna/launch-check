// Sitemap discovery: robots.txt Sitemap lines plus the usual paths, sitemap indexes followed two levels.

const decodeXml = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

export function parseSitemap(xml) {
  const type = /<sitemapindex[\s>]/i.test(xml) ? 'index' : 'urlset';
  const locs = [];
  for (const m of xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([\s\S]*?)\s*(?:\]\]>)?\s*<\/loc>/gi)) {
    const loc = decodeXml(m[1].trim());
    if (loc) locs.push(loc);
  }
  return { type, locs };
}

// mapUrl turns a URL from the sitemap (often on the production host) into one we can fetch.
export async function loadSitemaps({ origin, robots, fetcher, mapUrl = (u) => u, maxSitemaps = 50, maxUrls = 50000 }) {
  const declared = robots?.sitemaps || [];
  const defaults = ['/sitemap.xml', '/sitemap-index.xml', '/sitemap_index.xml'].map((p) => origin + p);
  const queue = [...new Set([...declared, ...defaults])].map((url) => ({ url, declared: declared.includes(url), depth: 0 }));
  const seen = new Set();
  const sitemaps = [];
  const urls = new Set();
  while (queue.length && sitemaps.length < maxSitemaps) {
    const item = queue.shift();
    const fetchUrl = mapUrl(item.url) || item.url;
    if (seen.has(fetchUrl)) continue;
    seen.add(fetchUrl);
    const r = await fetcher.get(fetchUrl);
    const isXml = r.status === 200 && r.body && /<(urlset|sitemapindex)[\s>]/i.test(r.body);
    if (!isXml) {
      if (item.declared) sitemaps.push({ url: item.url, fetchedFrom: fetchUrl, status: r.status, declared: true, type: null, count: 0, error: r.error || null });
      continue;
    }
    const parsed = parseSitemap(r.body);
    sitemaps.push({ url: item.url, fetchedFrom: fetchUrl, finalUrl: r.finalUrl, status: r.status, declared: item.declared, type: parsed.type, count: parsed.locs.length });
    if (parsed.type === 'index') {
      if (item.depth < 2) for (const loc of parsed.locs) queue.push({ url: loc, declared: false, depth: item.depth + 1 });
    } else {
      for (const loc of parsed.locs) {
        if (urls.size >= maxUrls) break;
        urls.add(loc);
      }
    }
  }
  return { sitemaps, urls: [...urls] };
}
