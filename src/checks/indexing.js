// Whether the preview can be indexed, whether noindex would ship, canonicals and the sitemap.
import { finding, plural, listText, wherePages, countTitle } from '../findings.js';
import { htmlPages } from '../crawl.js';
import { isAllowed } from '../robots.js';
import { pathOf, stripSlash, slashTwins, hostOf } from '../util/url.js';
import { mapLimit } from '../util/limit.js';
import { stackOf } from './stack.js';

const hasNoindex = (v) => /\bnoindex\b|\bnone\b/i.test(v || '');

export async function checkIndexing(ctx) {
  const { preview, live, fetcher, productionHosts } = ctx;
  const stack = stackOf(ctx);
  const findings = [];
  const passes = [];
  const pages = htmlPages(preview);
  const total = pages.length;
  const previewHost = new URL(preview.origin).host;
  const distinct = !productionHosts.has(previewHost);
  const prodOrigin = ctx.productionOrigin || (live && !live.error ? live.origin : `https://${[...productionHosts][0]}`);
  const prodLabel = new URL(prodOrigin).host;

  // Indexing signals on the preview.
  const headerNoindex = pages.filter((p) => hasNoindex(p.headers?.['x-robots-tag']));
  const metaNoindex = pages.filter((p) => hasNoindex(p.facts.robotsMeta));
  const robotsAllowsAll = isAllowed(preview.robots.parsed, '/', 'googlebot');
  const homeMetaNoindex = hasNoindex(preview.home?.facts?.robotsMeta);

  if (headerNoindex.length) {
    if (distinct) {
      passes.push(
        `The preview sends X-Robots-Tag: noindex${headerNoindex.length < total ? ` on ${headerNoindex.length} of ${total} pages` : ''}, so Google won't index ${previewHost}. Make sure the rule is limited to the preview hostname${stack.cf ? ' (https://:project.pages.dev/* in _headers)' : ''} so it can't reach ${prodLabel}.`,
      );
    } else {
      findings.push(
        finding({
          id: 'noindex-header',
          severity: 'P0',
          rank: 4,
          dayOne: true,
          title: 'The site tells Google not to index it',
          phrase: 'the site tells Google not to index it',
          problem: `${wherePages(headerNoindex.map((p) => p.finalUrl), total)} the server sends X-Robots-Tag: noindex. Pages drop out of search results as Google recrawls them.`,
          fix: `remove the header for ${previewHost}, keeping it only on preview hostnames.`,
          prompt: `Remove X-Robots-Tag: noindex for the production domain${stack.cf || stack.netlify ? ` in ${stack.headersFile}` : ''}. Keep it only for preview hostnames${stack.cf ? ' (https://:project.pages.dev/*)' : ''}.\n\nVerify: after deploy, curl -sI ${preview.origin}/ shows no x-robots-tag header.`,
        }),
      );
    }
  }

  if (metaNoindex.length) {
    const liveNoindex = new Set(
      htmlPages(live)
        .filter((p) => hasNoindex(p.facts.robotsMeta))
        .map((p) => stripSlash(pathOf(p.finalUrl))),
    );
    const unexpected = metaNoindex.filter((p) => !liveNoindex.has(stripSlash(pathOf(p.finalUrl))));
    if (unexpected.length) {
      const sitewide = homeMetaNoindex || unexpected.length > total / 2;
      findings.push(
        finding({
          id: sitewide ? 'noindex-in-html' : 'noindex-some-pages',
          severity: sitewide ? 'P0' : 'P1',
          rank: sitewide ? 4 : 33,
          dayOne: sitewide,
          title: sitewide ? 'A noindex tag would ship to production' : `${plural(unexpected.length, 'page')} ${unexpected.length === 1 ? 'has' : 'have'} a noindex tag`,
          phrase: sitewide ? 'a noindex tag would hide the site from Google' : null,
          problem: `${wherePages(unexpected.map((p) => p.finalUrl), total)} the HTML has <meta name="robots" content="${unexpected[0].facts.robotsMeta}">. ${sitewide ? 'It is part of the build, so it goes live with the site and removes it from Google.' : 'Check each is intentional (thank-you pages, for example); the live site indexes them today.'}`,
          fix: sitewide ? 'remove the robots meta tag from the build; keep the preview out of Google with a header instead.' : 'remove the tag from pages that should be found.',
          prompt: sitewide
            ? `Remove the robots noindex meta tag from the layout so it can't ship to production. If it was added to hide the preview, use a host-level X-Robots-Tag header for the preview hostname instead${stack.cf ? ' (https://:project.pages.dev/* in public/_headers)' : ''}.\n\nVerify: build, then grep -ri 'name="robots"' dist/ finds no noindex.`
            : null,
          evidence: { columns: ['Page', 'Robots meta'], rows: unexpected.slice(0, 50).map((p) => [pathOf(p.finalUrl), p.facts.robotsMeta]) },
        }),
      );
    }
  }

  if (!robotsAllowsAll) {
    findings.push(
      finding({
        id: 'robots-blocks-all',
        severity: 'P0',
        rank: 5,
        dayOne: true,
        title: 'robots.txt blocks the whole site',
        phrase: 'robots.txt would block Google from the whole site',
        problem: `${preview.origin}/robots.txt disallows "/" for Googlebot. ${distinct ? `If this file is part of the build, it goes live on ${prodLabel} and stops Google crawling the site. A Disallow also doesn't keep the preview out of results; Google can still list URLs it finds through links.` : 'Google stops crawling the site.'}`,
        fix: `allow crawling in the production robots.txt${distinct ? ', and hide the preview with an X-Robots-Tag header instead' : ''}.`,
        prompt: `Change robots.txt so production allows crawling:\n\nUser-agent: *\nAllow: /\n\nSitemap: ${prodOrigin}/sitemap-index.xml\n\n(Use the sitemap's real path.)${distinct ? ` Keep the preview out of Google with an X-Robots-Tag: noindex header on the preview hostname only${stack.cf ? ' (https://:project.pages.dev/* in public/_headers)' : ''}.` : ''}\n\nVerify: build, then confirm dist/robots.txt has no "Disallow: /" line.`,
        evidence: { columns: ['robots.txt'], rows: [[preview.robots.text.slice(0, 600)]] },
      }),
    );
  }

  const canonicalsToProd = pages.filter((p) => p.facts.canonical && productionHosts.has(hostOf(p.facts.canonical))).length;
  if (distinct && !headerNoindex.length && !homeMetaNoindex && robotsAllowsAll) {
    const robotsPart = preview.robots.status === 200 ? 'robots.txt allows everything' : 'there is no robots.txt';
    const canonPart =
      canonicalsToProd > total / 2
        ? `The canonicals point to the live domain, which limits the damage, but the ${previewHost} copy stays online after launch.`
        : `The canonicals don't point at ${prodLabel}, so Google can treat the preview as a second copy of the site.`;
    findings.push(
      finding({
        id: 'preview-indexable',
        severity: 'P0',
        rank: 8,
        title: `${previewHost} can be indexed`,
        problem: `${robotsPart} and there's no noindex header. ${canonPart}`,
        fix: `send X-Robots-Tag: noindex on the preview hostname only, so it never reaches ${prodLabel}.`,
        prompt: stack.cf
          ? `Keep the pages.dev hostnames out of search results without affecting the real domain. Add to public/_headers:\n\nhttps://:project.pages.dev/*\n  X-Robots-Tag: noindex\n\nhttps://:version.:project.pages.dev/*\n  X-Robots-Tag: noindex\n\nThese rules only match pages.dev hostnames. Don't add a robots meta tag or a Disallow to robots.txt; both would ship to production.\n\nVerify: after deploy, curl -sI ${preview.origin}/ shows x-robots-tag: noindex. After launch, curl -sI ${prodOrigin}/ must not.`
          : `Send X-Robots-Tag: noindex on the preview hostname (${previewHost}) only, using ${stack.headersFile} or the host's settings. Don't add a robots meta tag or a Disallow to robots.txt; both would ship to production.\n\nVerify: curl -sI ${preview.origin}/ shows x-robots-tag: noindex, and the production domain doesn't.`,
      }),
    );
  } else if (distinct && robotsAllowsAll && !metaNoindex.length && headerNoindex.length) {
    // covered by the pass above
  }

  // Canonicals.
  const missing = [];
  const onPreview = [];
  const foreign = [];
  const otherPage = [];
  const sameSite = new Map();
  for (const p of pages) {
    const c = p.facts.canonical;
    const from = pathOf(p.finalUrl);
    if (!c) {
      missing.push(from);
      continue;
    }
    const h = hostOf(c);
    if (h === previewHost && distinct) {
      onPreview.push([from, c]);
      continue;
    }
    if (h !== previewHost && !productionHosts.has(h)) {
      foreign.push([from, c]);
      continue;
    }
    const target = preview.toSite(c);
    if (!target) continue;
    const to = pathOf(target);
    if (to !== from && !slashTwins(to, from)) otherPage.push([from, to]);
    if (!sameSite.has(target)) sameSite.set(target, []);
    sameSite.get(target).push(from);
  }

  if (onPreview.length) {
    findings.push(
      finding({
        id: 'canonical-preview-host',
        severity: 'P0',
        rank: 7,
        title: onPreview.length >= total && total > 2 ? 'Canonicals point at the preview domain' : `${countTitle(onPreview.length, 'canonical')} point${onPreview.length === 1 ? 's' : ''} at the preview domain`,
        problem: `${wherePages(onPreview.map(([f]) => f), total)} the canonical URL is on ${previewHost}. After launch it would tell Google the real page is the preview copy.`,
        fix: `build every canonical from the production domain (${prodLabel}).`,
        prompt: stack.astro
          ? `Canonical URLs must use the production domain, never ${previewHost}.\n\n1. In astro.config.mjs set site: '${prodOrigin}'.\n2. Build canonicals from it (new URL(Astro.url.pathname, Astro.site)), not from the request URL.\n3. Search src/ for hard-coded "${previewHost}" and replace each with the site setting.\n\nVerify: build, then grep -r "${previewHost}" dist/ returns nothing.`
          : `Make canonical URLs use ${prodOrigin}, never ${previewHost}. Search the source for hard-coded "${previewHost}" and for canonicals built from the request URL.\n\nVerify: build, then grep -r "${previewHost}" on the output returns nothing.`,
        evidence: { columns: ['Page', 'Canonical'], rows: onPreview.slice(0, 50) },
      }),
    );
  }

  if (foreign.length) {
    const hosts = [...new Set(foreign.map(([, c]) => hostOf(c)))];
    findings.push(
      finding({
        id: 'canonical-foreign',
        severity: 'P1',
        rank: 27,
        title: `${countTitle(foreign.length, 'canonical')} point${foreign.length === 1 ? 's' : ''} at another domain`,
        problem: `${wherePages(foreign.map(([f]) => f), total)} the canonical points at ${listText(hosts)}, so Google may index that domain instead.`,
        fix: `point canonicals at ${prodLabel}.`,
        prompt: `Canonicals on these pages point at ${listText(hosts)}. Make them use ${prodOrigin} with the page's own path:\n\n${foreign
          .slice(0, 20)
          .map(([f, c]) => `${f} (now ${c})`)
          .join('\n')}\n\nVerify: build, then confirm every canonical in dist starts with ${prodOrigin}.`,
        evidence: { columns: ['Page', 'Canonical'], rows: foreign.slice(0, 50) },
      }),
    );
  }

  const targets = await mapLimit([...sameSite.keys()].slice(0, 300), 6, async (t) => ({ t, r: await fetcher.get(t) }));
  const badTargets = targets.filter(({ r }) => r.status !== 200 || r.chain.length);
  if (badTargets.length) {
    const rows = badTargets.map(({ t, r }) => [sameSite.get(t)[0] + (sameSite.get(t).length > 1 ? ` and ${sameSite.get(t).length - 1} more` : ''), pathOf(t), r.chain.length ? `${r.chain[0].status} to ${pathOf(r.finalUrl)}` : String(r.status || r.error)]);
    findings.push(
      finding({
        id: 'canonical-redirects',
        severity: 'P1',
        rank: 28,
        title: `${countTitle(badTargets.length, 'canonical URL')} ${badTargets.length === 1 ? "doesn't" : "don't"} return 200`,
        problem: `${listText(rows.map((r) => `${r[1]} (${r[2]})`))}. Google ignores canonicals that don't return 200.`,
        fix: 'make each canonical the exact URL that returns 200.',
        prompt: `These canonical URLs don't return 200. Make each one the exact final URL of its page:\n\n${rows.map((r) => `${r[1]}: ${r[2]}`).join('\n')}\n\nVerify: build and deploy, then curl -sI each canonical and confirm 200 with no redirect.`,
        evidence: { columns: ['Page', 'Canonical', 'Result'], rows },
      }),
    );
  }

  if (missing.length) {
    findings.push(
      finding({
        id: 'canonical-missing',
        severity: 'P2',
        rank: 50,
        title: `${countTitle(missing.length, 'page')} ${missing.length === 1 ? 'has' : 'have'} no canonical`,
        where: listText(missing, 3),
        problem: `${wherePages(missing, total)}.`,
        fix: 'add a self-referencing canonical in the layout.',
        prompt: `Add a self-referencing canonical link to the shared layout so every page has one, built from the production domain${stack.astro ? ' (new URL(Astro.url.pathname, Astro.site))' : ''}.\n\nVerify: build, then confirm every HTML file in dist has exactly one rel="canonical".`,
        evidence: { columns: ['Page'], rows: missing.slice(0, 50).map((m) => [m]) },
      }),
    );
  }

  if (otherPage.length) {
    findings.push(
      finding({
        id: 'canonical-other-page',
        severity: 'P2',
        rank: 51,
        title: `${countTitle(otherPage.length, 'page')} name${otherPage.length === 1 ? 's' : ''} a different page as canonical`,
        where: listText(otherPage.map(([f]) => f), 3),
        problem: `${listText(otherPage.map(([f, t]) => `${f} → ${t}`))}. Fine for deliberate duplicates; otherwise those pages drop out of search.`,
        fix: 'check each is deliberate; otherwise make the canonical self-referencing.',
        evidence: { columns: ['Page', 'Canonical path'], rows: otherPage.slice(0, 50) },
      }),
    );
  }

  if (!missing.length && !onPreview.length && !foreign.length && !badTargets.length && total) {
    passes.push(`Every page has a canonical on ${prodLabel === previewHost ? 'its own domain' : prodLabel} that returns 200.`);
  }

  // Sitemap.
  const sm = preview.sitemap;
  const valid = sm.sitemaps.filter((s) => s.type);
  if (!valid.length) {
    findings.push(
      finding({
        id: 'sitemap-missing',
        severity: 'P1',
        rank: 29,
        title: 'No sitemap found',
        problem: `there's no sitemap at /sitemap.xml, /sitemap-index.xml or /sitemap_index.xml, and robots.txt doesn't declare one.`,
        fix: 'generate a sitemap at build time and declare it in robots.txt.',
        prompt: stack.astro
          ? `Add @astrojs/sitemap with site: '${prodOrigin}' in astro.config.mjs, and add "Sitemap: ${prodOrigin}/sitemap-index.xml" to public/robots.txt.\n\nVerify: build, then confirm dist/sitemap-index.xml exists and lists every page.`
          : `Generate a sitemap at build time listing every indexable page on ${prodOrigin}, and declare it in robots.txt.\n\nVerify: build, then confirm the sitemap exists and lists every page.`,
      }),
    );
  } else {
    const urls = sm.urls;
    const byHost = (pred) => urls.filter((u) => pred(hostOf(u)));
    const previewUrls = distinct ? byHost((h) => h === previewHost) : [];
    const foreignUrls = byHost((h) => h !== previewHost && !productionHosts.has(h));
    if (previewUrls.length) {
      findings.push(
        finding({
          id: 'sitemap-preview-host',
          severity: 'P0',
          rank: 7.5,
          title: 'The sitemap lists preview URLs',
          problem: `${plural(previewUrls.length, 'URL')} in the sitemap use ${previewHost}. After launch Google would be sent to the preview.`,
          fix: `build sitemap URLs from ${prodLabel}.`,
          prompt: `Sitemap URLs must use ${prodOrigin}.${stack.astro ? ` Set site: '${prodOrigin}' in astro.config.mjs; @astrojs/sitemap builds URLs from it.` : ''}\n\nVerify: build, then grep "${previewHost}" in the sitemap files returns nothing.`,
          evidence: { columns: ['Sitemap URL'], rows: previewUrls.slice(0, 30).map((u) => [u]) },
        }),
      );
    }
    if (foreignUrls.length) {
      findings.push(
        finding({
          id: 'sitemap-foreign-host',
          severity: 'P1',
          rank: 29.5,
          title: 'The sitemap lists URLs on another domain',
          problem: `${plural(foreignUrls.length, 'URL')} use ${listText([...new Set(foreignUrls.map(hostOf))])}. Google ignores sitemap URLs on other domains.`,
          fix: `use ${prodLabel} for every sitemap URL.`,
          evidence: { columns: ['Sitemap URL'], rows: foreignUrls.slice(0, 30).map((u) => [u]) },
        }),
      );
    }
    const statusOf = (u) => {
      const key = preview.toSite(u);
      return key ? preview.pages.get(key) : null;
    };
    const bad = [];
    for (const u of urls) {
      const rec = statusOf(u);
      if (!rec || rec.status == null) continue;
      if (rec.status !== 200) bad.push([pathOf(u), String(rec.status || rec.error)]);
      else if (rec.chain?.length) bad.push([pathOf(u), `${rec.chain[0].status} to ${pathOf(rec.finalUrl)}`]);
    }
    if (bad.length) {
      findings.push(
        finding({
          id: 'sitemap-bad-urls',
          severity: 'P1',
          rank: 29.7,
          title: `${countTitle(bad.length, 'sitemap URL')} ${bad.length === 1 ? "doesn't" : "don't"} return 200`,
          problem: `${bad.length === 1 ? `${bad[0][0]} returns ${bad[0][1]}` : listText(bad.map(([p, s]) => `${p} (${s})`))}. A sitemap should list only final URLs that return 200; errors here make Google trust it less.`,
          fix: 'remove missing pages from the sitemap and list redirected ones by their final URL.',
          prompt: `These sitemap entries don't return 200:\n\n${bad.map(([p, s]) => `${p}: ${s}`).join('\n')}\n\nFind where each comes from (a page file, a content entry, or the sitemap config's customPages) and remove it, or replace it with the page's final URL.\n\nVerify: build, then confirm none of these paths is in the sitemap files.`,
          evidence: { columns: ['Sitemap URL', 'Result'], rows: bad.slice(0, 50) },
        }),
      );
    }
    const inSitemap = new Set(urls.map((u) => stripSlash(pathOf(u))));
    const indexable = pages.filter((p) => !hasNoindex(p.facts.robotsMeta) && !hasNoindex(p.headers?.['x-robots-tag']) && stripSlash(pathOf(p.finalUrl)) !== '/404');
    const notListed = indexable.map((p) => pathOf(p.finalUrl)).filter((p) => !inSitemap.has(stripSlash(p)));
    if (notListed.length) {
      findings.push(
        finding({
          id: 'sitemap-incomplete',
          severity: 'P2',
          rank: 52,
          title: `${countTitle(notListed.length, 'page')} missing from the sitemap`,
          where: listText(notListed, 3),
          problem: `${listText(notListed, 5)} ${notListed.length === 1 ? 'is' : 'are'} linked from the site but not listed in the sitemap.`,
          fix: 'list every indexable page in the sitemap.',
          evidence: { columns: ['Page'], rows: notListed.slice(0, 50).map((p) => [p]) },
        }),
      );
    }
    if (!preview.robots.parsed.sitemaps.length) {
      findings.push(
        finding({
          id: 'sitemap-not-in-robots',
          severity: 'P2',
          rank: 53,
          title: "robots.txt doesn't declare the sitemap",
          where: 'robots.txt',
          problem: `the sitemap exists at ${pathOf(valid[0].url)}, but robots.txt has no Sitemap line, so crawlers other than Google may miss it.`,
          fix: `add "Sitemap: ${prodOrigin}${pathOf(valid[0].url)}" to robots.txt.`,
          prompt: `Add this line to ${stack.astro ? 'public/robots.txt' : 'robots.txt'} (create the file if needed, allowing all crawlers):\n\nSitemap: ${prodOrigin}${pathOf(valid[0].url)}\n\nVerify: build, then cat dist/robots.txt.`,
        }),
      );
    }
    if (!bad.length && !previewUrls.length && !foreignUrls.length) {
      passes.push(`The sitemap lists ${plural(urls.length, 'URL')}, all returning 200 on the preview.`);
    }
  }

  if (preview.robots.status !== 200) {
    findings.push(
      finding({
        id: 'robots-missing',
        severity: 'P2',
        rank: 54,
        title: 'There is no robots.txt',
        where: '/robots.txt',
        problem: `${preview.origin}/robots.txt returns ${preview.robots.status || 'nothing'}. Crawling still works, but there's nowhere to declare the sitemap.`,
        fix: 'add a robots.txt that allows crawling and names the sitemap.',
        prompt: `Add ${stack.astro ? 'public/robots.txt' : 'robots.txt'}:\n\nUser-agent: *\nAllow: /\n\nSitemap: ${prodOrigin}/sitemap-index.xml\n\n(Use the sitemap's real path.)\n\nVerify: build, then cat dist/robots.txt.`,
      }),
    );
  }

  return { findings, passes, data: { headerNoindex: headerNoindex.length, metaNoindex: metaNoindex.length, robotsAllowsAll, distinct } };
}
