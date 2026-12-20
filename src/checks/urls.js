// URL form (trailing slashes), duplicate URLs, internal links and the 404 page on the new site.
import { finding, plural, listText, countTitle, upperFirst, pageName } from '../findings.js';
import { htmlPages } from '../crawl.js';
import { pathOf, slashStyle, majority, countBy, stripSlash, slashTwins, isAssetPath, hostOf, toUrl } from '../util/url.js';
import { mapLimit } from '../util/limit.js';
import { stackOf } from './stack.js';

const pathname = (p) => toUrl(p, 'http://x')?.pathname || p;

function styleOf(paths) {
  const styles = paths.map((p) => pathname(p)).filter((p) => !isAssetPath(p)).map(slashStyle).filter((s) => s !== 'root');
  if (!styles.length) return null;
  const counts = countBy(styles);
  const style = majority(styles);
  return { style, counts, total: styles.length, mixed: Object.keys(counts).length > 1 };
}

function toggled(path) {
  const p = pathname(path);
  if (p === '/') return null;
  return p.endsWith('/') ? stripSlash(p) : `${p}/`;
}

// "/work", "/work/" or "/work.html" for a style, using a real path from the site.
const formOf = (base, style) => (style === 'slash' ? `${base}/` : style === 'file' ? `${base}.html` : base);
const describe = (base, style) =>
  style === 'slash' ? `a trailing slash (${formOf(base, style)})` : style === 'noslash' ? `no trailing slash (${base})` : style === 'file' ? `.html endings (${formOf(base, style)})` : 'mixed endings';

export async function checkUrls(ctx) {
  const { live, preview, fetcher, options = {} } = ctx;
  const stack = stackOf(ctx);
  const findings = [];
  const passes = [];
  const pages = htmlPages(preview);
  const previewHost = new URL(preview.origin).host;

  // What form each part of the new site uses.
  const served = styleOf(pages.map((p) => pathOf(p.finalUrl)));
  const canonicals = styleOf(pages.map((p) => p.facts.canonical && preview.toSite(p.facts.canonical)).filter(Boolean).map(pathOf));
  const sitemap = styleOf(preview.sitemap.urls.map((u) => pathOf(u)));
  const linkPaths = new Set();
  for (const p of pages) {
    for (const l of p.facts.links) {
      const s = l.href && preview.toSite(l.href);
      if (s) linkPaths.add(pathOf(s));
    }
  }
  const links = styleOf([...linkPaths]);
  const liveStyle = live && !live.error ? styleOf(htmlPages(live).map((p) => pathOf(p.finalUrl))) : null;

  const sample = pages.map((p) => pathname(pathOf(p.finalUrl))).filter((p) => p !== '/' && !isAssetPath(p));
  const base = stripSlash(sample.sort((a, b) => a.length - b.length)[0] || '/work').replace(/\.html?$/, '') || '/work';
  const nested = stripSlash(sample.find((p) => stripSlash(p).split('/').length > 2) || '').replace(/\.html?$/, '');

  // How the server answers the other form of a URL.
  const probes = await mapLimit(sample.slice(0, 3), 3, async (p) => {
    const other = toggled(p);
    const r = await fetcher.probe(preview.origin + other);
    const location = r.chain[0]?.location ? pathOf(r.chain[0].location) : null;
    return { path: p, other, status: r.status, location };
  });
  const kinds = probes.map((x) => (x.status === 200 ? 'both' : [301, 308].includes(x.status) ? 'permanent' : [302, 303, 307].includes(x.status) ? 'temporary' : x.status >= 400 ? 'missing' : 'other'));
  const behaviour = probes.length ? { kind: majority(kinds), status: probes[0].status, probes } : null;

  const signals = [
    ['internal links', links, links ? `${links.total} unique paths` : null],
    ['sitemap URLs', sitemap, null],
    ['canonicals', canonicals, null],
  ].filter(([, s]) => s);

  const evidence = {
    columns: ['Signal', 'Form used', 'Count'],
    rows: [
      ...(liveStyle ? [['Live site URLs', formOf(base, liveStyle.style), String(liveStyle.total)]] : []),
      ...(served ? [['Preview pages (after redirects)', formOf(base, served.style), String(served.total)]] : []),
      ...signals.map(([name, s]) => [`Preview ${name}`, s.mixed ? `mostly ${formOf(base, s.style)} (${Object.entries(s.counts).map(([k, n]) => `${n} ${formOf(base, k)}`).join(', ')})` : formOf(base, s.style), String(s.total)]),
      ...(behaviour ? behaviour.probes.map((x) => [`Requesting ${x.other}`, x.location ? `${x.status} to ${x.location}` : String(x.status), '']) : []),
    ],
  };

  let styleFinding = false;
  if (liveStyle && served && liveStyle.style !== served.style) {
    styleFinding = true;
    const L = liveStyle.style;
    const S = served.style;
    const slashCase = [L, S].every((s) => s === 'slash' || s === 'noslash');
    let s1 = `the live site's URLs have ${describe(base, L)}, but the preview serves pages at ${formOf(base, S)}`;
    if (behaviour?.kind === 'permanent' || behaviour?.kind === 'temporary') s1 += ` and ${stack.hostName} ${behaviour.status}-redirects ${formOf(base, L)} to ${formOf(base, S)}`;
    else if (behaviour?.kind === 'both') s1 += ` while also answering ${formOf(base, L)} with a 200, so every page has two URLs`;
    else if (behaviour?.kind === 'missing') s1 += ` and ${formOf(base, L)} returns ${behaviour.status}`;
    // Group the signals by the form they use; a signal split between forms is described on its own.
    const byStyle = new Map();
    const split = [];
    for (const [name, s, extra] of signals) {
      const label = extra ? `${name} (${extra})` : name;
      const minority = s.total - (s.counts[s.style] || 0);
      if (s.mixed && minority / s.total >= 0.2) {
        split.push(`${label} mix both (${Object.entries(s.counts).map(([k, n]) => `${n} ${formOf(base, k)}`).join(', ')})`);
        continue;
      }
      if (!byStyle.has(s.style)) byStyle.set(s.style, []);
      byStyle.get(s.style).push(label);
    }
    const s2 = [...[...byStyle].map(([st, names]) => `${listText(names)} use ${formOf(base, st)}`), ...split].join('; ');
    const disagree = byStyle.size > 1 || split.length > 0;
    const want = L === 'noslash' ? 'no trailing slash' : L === 'slash' ? 'a trailing slash' : '.html endings';
    const prodOrigin = ctx.productionOrigin || live.origin;
    let prompt;
    if (stack.astro && (L === 'noslash' || L === 'slash')) {
      const never = L === 'noslash';
      const files = never ? [`${base.slice(1)}.html`, nested && `${nested.slice(1)}.html`].filter(Boolean) : [`${base.slice(1)}/index.html`, nested && `${nested.slice(1)}/index.html`].filter(Boolean);
      const notFile = never ? `${base.slice(1)}/index.html` : `${base.slice(1)}.html`;
      prompt = [
        `Make every URL match the live site, which uses ${never ? `no trailing slash (${base})` : `a trailing slash (${base}/)`}.`,
        '',
        `1. In astro.config.mjs set trailingSlash: '${never ? 'never' : 'always'}' and build: { format: '${never ? 'file' : 'directory'}' }.`,
        `2. Make canonical URLs and sitemap entries ${prodOrigin}<path> with no .html and ${never ? 'no trailing slash' : 'a trailing slash'}. The homepage stays ${prodOrigin}/.`,
        `3. ${never ? 'Remove trailing slashes from' : 'Add trailing slashes to'} internal links in components and Markdown content, and ${never ? 'from' : 'to'} targets in ${stack.redirectsFile}.`,
        '',
        `Verify: build, then confirm dist contains ${listText(files)} and no ${notFile}; no canonical ${never ? 'ends in "/" (except the homepage)' : 'lacks a trailing slash'} or contains ".html"; sitemap URLs match the canonicals. After deploy, curl -sI <preview>${formOf(base, L)} returns 200 and <preview>${formOf(base, S)} redirects to ${formOf(base, L)}.`,
      ].join('\n');
    } else {
      prompt = [
        `Make every URL match the live site, which uses ${describe(base, L)}.`,
        '',
        `1. Configure the framework's trailing-slash and output settings, and ${stack.hostName}, so ${formOf(base, L)} is served with a 200 and ${formOf(base, S)} redirects to it with a 301.`,
        `2. Make canonical URLs, sitemap entries, internal links and redirect targets use ${formOf(base, L)} form. The homepage stays ${prodOrigin}/.`,
        '',
        `Verify: after deploy, curl -sI <preview>${formOf(base, L)} returns 200 and <preview>${formOf(base, S)} returns a single 301 to ${formOf(base, L)}; canonicals and sitemap URLs match.`,
      ].join('\n');
    }
    findings.push(
      finding({
        id: 'url-style-change',
        severity: 'P0',
        rank: 6,
        title: slashCase ? 'Trailing slashes conflict' : 'URL endings change at launch',
        problem: `${s1}. ${upperFirst(s2)}. Launching as-is changes every URL Google has indexed${disagree ? ' and sends mixed signals' : ''}.`,
        fix: `${want} everywhere, matching the live site.`,
        prompt,
        evidence,
      }),
    );
  } else if (served) {
    const off = signals.filter(([, s]) => s.style !== served.style);
    if (off.length) {
      styleFinding = true;
      findings.push(
        finding({
          id: 'url-style-mixed',
          severity: 'P1',
          rank: 30,
          title: `${upperFirst(listText(off.map(([n]) => n)))} use a different URL form from the pages`,
          problem: `pages are served at ${formOf(base, served.style)}, but ${off.map(([n, s]) => `${n} use ${formOf(base, s.style)}`).join(' and ')}. Each mismatched link costs a redirect, and a canonical that redirects can be ignored.`,
          fix: `use ${formOf(base, served.style)} form everywhere.`,
          prompt: `Pages on this site are served at ${formOf(base, served.style)}. Make ${listText(off.map(([n]) => n))} use the same form (${describe(base, served.style)}), in components, Markdown content and the sitemap config. The homepage stays "/".\n\nVerify: build, then confirm no internal link, canonical or sitemap URL ${served.style === 'slash' ? 'lacks a trailing slash' : 'ends in "/"'} (except the homepage).`,
          evidence,
        }),
      );
    } else {
      passes.push(`URLs are consistent: pages, canonicals, the sitemap and internal links all use ${formOf(base, served.style)}${liveStyle ? ', matching the live site' : ''}.`);
    }
  }

  if (behaviour?.kind === 'both') {
    // Canonicals that all name the served form let Google pick one copy, so it's tidying rather than a launch risk.
    const settled = Boolean(canonicals && !canonicals.mixed && (!served || canonicals.style === served.style));
    findings.push(
      finding({
        id: 'url-duplicates',
        severity: settled ? 'P2' : 'P1',
        rank: 31,
        title: 'Every page answers at two URLs',
        where: settled ? 'every page' : null,
        problem: `both ${listText(behaviour.probes.slice(0, 2).map((x) => `${x.path} and ${x.other}`))} return 200, so search engines see two copies of each page.${settled ? ` The canonicals all name the ${formOf(base, canonicals.style)} form, which limits the damage.` : ''}`,
        fix: `redirect the other form to ${formOf(base, served?.style || 'noslash')} with a 301.`,
        prompt: `On ${stack.hostName}, make ${formOf(base, served?.style || 'noslash')} the only form that returns 200: requests for the other form should get a single 301 to it. Check the framework's trailing-slash setting first; add redirect rules only if that can't do it.\n\nVerify: curl -sI <preview>${behaviour.probes[0].other} returns a 301 to ${behaviour.probes[0].path}.`,
        evidence,
      }),
    );
  } else if (behaviour?.kind === 'missing' && !styleFinding) {
    findings.push(
      finding({
        id: 'url-other-form-404',
        severity: 'P1',
        rank: 32,
        title: `${formOf(base, served?.style === 'slash' ? 'noslash' : 'slash')} returns 404 instead of redirecting`,
        problem: `requesting ${behaviour.probes[0].other} returns ${behaviour.probes[0].status}. Anyone who types or links the other form hits a 404.`,
        fix: `redirect the other form to ${behaviour.probes[0].path} with a 301.`,
        evidence,
      }),
    );
  }

  // Internal links: broken targets and redirects.
  const total = pages.length;
  const broken = new Map();
  const redirected = new Map();
  const assetLinks = new Map();
  for (const page of pages) {
    const from = pathOf(page.finalUrl);
    for (const l of page.facts.links) {
      const key = l.href && preview.toSite(l.href);
      if (!key) continue;
      const path = pathOf(key);
      if (isAssetPath(new URL(key).pathname)) {
        if (!assetLinks.has(key)) assetLinks.set(key, new Set());
        assetLinks.get(key).add(from);
        continue;
      }
      const rec = preview.pages.get(key);
      if (!rec || rec.status == null) continue;
      if (rec.status >= 400 || rec.status === 0) {
        if (!broken.has(path)) broken.set(path, { path, status: rec.status || rec.error, pages: new Set() });
        broken.get(path).pages.add(from);
      } else if (rec.chain?.length && !slashTwins(path, pathOf(rec.finalUrl))) {
        if (!redirected.has(path)) redirected.set(path, { path, to: hostOf(rec.finalUrl) === previewHost ? pathOf(rec.finalUrl) : rec.finalUrl, pages: new Set() });
        redirected.get(path).pages.add(from);
      }
    }
  }
  const assetResults = await mapLimit([...assetLinks.keys()].slice(0, 100), 6, async (u) => ({ u, r: await fetcher.head(u) }));
  for (const { u, r } of assetResults) {
    if (r.status >= 400 || r.status === 0) broken.set(pathOf(u), { path: pathOf(u), status: r.status || r.error, pages: assetLinks.get(u) });
  }

  if (broken.size) {
    const list = [...broken.values()];
    findings.push(
      finding({
        id: 'links-broken',
        severity: 'P1',
        rank: 25,
        title: `${countTitle(list.length, 'internal link')} ${list.length === 1 ? 'is' : 'are'} broken`,
        problem:
          list.length === 1
            ? `${listText([...list[0].pages].map(pageName), 3)} link${list[0].pages.size === 1 ? 's' : ''} to ${list[0].path}, which returns ${list[0].status}.`
            : `${listText(list.map((b) => `${b.path} (${b.status})`))}, linked from ${plural(new Set(list.flatMap((b) => [...b.pages])).size, 'page')}.`,
        where: listText(list.map((b) => b.path), 3),
        fix: list.length === 1 ? 'point the link at a page that exists, or remove it.' : 'point each link at a page that exists, or remove it.',
        prompt: `Fix these broken internal links. For each, find the link in the source (components, layouts or Markdown content), work out which existing page it meant, and update it; if no page fits, remove the link and tell me.\n\n${list.map((b) => `${b.path} (${b.status}), linked from ${[...b.pages].slice(0, 5).join(', ')}`).join('\n')}\n\nVerify: build, then confirm none of these paths appears as a link target in dist.`,
        evidence: { columns: ['Broken target', 'Status', 'Linked from'], rows: list.map((b) => [b.path, String(b.status), [...b.pages].slice(0, 6).join(', ') + (b.pages.size > 6 ? ` and ${b.pages.size - 6} more` : '')]) },
      }),
    );
  } else if (total) {
    passes.push(`No broken internal links across ${plural(total, 'page')}.`);
  }

  if (redirected.size) {
    const list = [...redirected.values()];
    findings.push(
      finding({
        id: 'links-redirect',
        severity: 'P2',
        rank: 40,
        title: `${countTitle(list.length, 'internal link')} go${list.length === 1 ? 'es' : ''} through a redirect`,
        where: listText(list.map((r) => r.path), 3),
        problem: `${listText(list.map((r) => `${r.path} → ${r.to}`))}.`,
        fix: 'link straight to the final URL.',
        prompt: `Update these internal links to point straight at their final URL:\n\n${list.map((r) => `${r.path} → ${r.to}`).join('\n')}\n\nVerify: build, then grep dist for the old paths as link targets; none should remain.`,
        evidence: { columns: ['Link', 'Ends at', 'Linked from'], rows: list.map((r) => [r.path, r.to, [...r.pages].slice(0, 4).join(', ')]) },
      }),
    );
  }

  if (options.external) {
    const external = new Map();
    for (const page of pages) {
      for (const l of page.facts.links) {
        if (!l.href || preview.toSite(l.href)) continue;
        if (!external.has(l.href)) external.set(l.href, new Set());
        external.get(l.href).add(pathOf(page.finalUrl));
      }
    }
    const results = await mapLimit([...external.keys()].slice(0, 150), 4, async (u) => ({ u, r: await fetcher.head(u) }));
    const bad = results.filter(({ r }) => r.status === 404 || r.status === 410 || r.status >= 500 || (r.status === 0 && !/ENOTFOUND|EAI_AGAIN|timeout/.test(r.error || '')));
    if (bad.length) {
      findings.push(
        finding({
          id: 'links-external-broken',
          severity: 'P2',
          rank: 45,
          title: `${countTitle(bad.length, 'external link')} look${bad.length === 1 ? 's' : ''} broken`,
          where: listText(bad.map(({ u }) => u), 2),
          problem: `${listText(bad.map(({ u, r }) => `${u} (${r.status || r.error})`), 3)}. Some sites refuse automated requests, so open each one before changing it.`,
          fix: 'update or remove the links that are really gone.',
          evidence: { columns: ['Link', 'Result', 'On'], rows: bad.map(({ u, r }) => [u, String(r.status || r.error), [...external.get(u)].slice(0, 3).join(', ')]) },
        }),
      );
    }
  }

  // The 404 page.
  const nf = preview.notFound;
  if (nf) {
    const finalPath = nf.finalUrl ? pathOf(nf.finalUrl) : null;
    if (nf.status === 200 && !nf.chain?.length) {
      findings.push(
        finding({
          id: 'soft-404',
          severity: 'P1',
          rank: 26,
          title: 'Missing pages return 200 instead of 404',
          problem: `${pathOf(nf.url)} doesn't exist but returns 200, so search engines can index error pages and broken links go unnoticed.${stack.cf ? ' Cloudflare Pages treats a project with no top-level 404.html as a single-page app and answers every unknown URL with the homepage.' : ''}`,
          fix: 'add a 404 page so unknown URLs return a real 404.',
          prompt: `Add a 404 page${stack.astro ? ' at src/pages/404.astro, using the site layout, with a short message and links to the homepage and contact page' : ''}, so unknown URLs return status 404.\n\nVerify: build, confirm dist/404.html exists, then after deploy curl -sI <preview>/this-page-does-not-exist returns 404.`,
        }),
      );
    } else if (nf.chain?.length && finalPath && stripSlash(finalPath) === '/') {
      findings.push(
        finding({
          id: 'not-found-redirect',
          severity: 'P2',
          rank: 41,
          title: 'Missing pages redirect to the homepage',
          where: 'any unknown URL',
          problem: 'unknown URLs redirect to the homepage. Google treats that as a soft 404, and visitors lose the chance to see what went wrong.',
          fix: 'return a 404 page instead.',
        }),
      );
    } else if (nf.status === 404 && (!nf.html || nf.bytes < 512)) {
      findings.push(
        finding({
          id: 'not-found-unstyled',
          severity: 'P2',
          rank: 42,
          title: 'The 404 page is unstyled',
          where: 'any unknown URL',
          problem: `missing pages return 404, but the page is ${nf.html ? `only ${nf.bytes} bytes` : 'not HTML'}, so visitors get a bare error with no way back into the site.`,
          fix: 'add a styled 404 page with links to the homepage and contact page.',
        }),
      );
    } else if (nf.status === 404) {
      passes.push('Missing pages return a styled 404 page.');
    }
  }

  return { findings, passes, data: { styles: { live: liveStyle, served, canonicals, sitemap, links, behaviour } } };
}
