// Files the new site loads: old-platform CDNs, mixed content, broken files, caching, heavy images, favicon.
import { finding, plural, listText, wherePages, countTitle } from '../findings.js';
import { htmlPages } from '../crawl.js';
import { cssUrls } from '../html.js';
import { platformOfAssetHost, webflowSiteIdOf } from '../platforms.js';
import { pathOf, hostOf, normalize } from '../util/url.js';
import { mapLimit } from '../util/limit.js';
import { stackOf } from './stack.js';

const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg)(\?|$)/i;
// Build output folders that only hold fingerprinted files, or a name with a hash in it (letters and digits).
const HASHED = /\/(_astro|_next\/static|_nuxt|_app\/immutable)\/|[.-](?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{8,}\.(js|css|woff2?|png|jpe?g|webp|avif|svg)$/;
const CAMERA_NAME = /^(img|dsc|dscn|dscf|pxl|mvimg|screenshot|screen[\s_-]?shot|image|photo|untitled|copy[\s_-]of)[\s_-]?\d*([\s_-]\d+)*$/i;

// The name a person gave the file, without what platforms and build tools add:
// Webflow's 24-character asset prefix and -p-500 variants, and 8-character build hashes (photo.BxR3k9aQ).
export function imageStem(src) {
  let u;
  try {
    u = new URL(src);
  } catch {
    return '';
  }
  // Astro's image endpoint carries the original in ?href=.
  if (/\/_image$/.test(u.pathname) && u.searchParams.get('href')) return imageStem(new URL(u.searchParams.get('href'), u));
  let stem = decodeURIComponent(u.pathname.split('/').pop() || '').replace(/\.[a-z0-9]+$/i, '');
  stem = stem.replace(/^[0-9a-f]{24}_/i, '').replace(/-p-\d+(x\d+)?$/i, '');
  const m = stem.match(/^(.+)[._-]([A-Za-z0-9_-]{8})$/);
  if (m && /\d/.test(m[2]) && /[A-Za-z]/.test(m[2]) && !/[-_]/.test(m[2])) stem = m[1];
  return stem;
}

function maxAge(cc) {
  const m = String(cc || '').match(/(?:s-)?max-age\s*=\s*(\d+)/i);
  return m ? Number(m[1]) : 0;
}

export async function checkAssets(ctx) {
  const { preview, live, fetcher } = ctx;
  const stack = stackOf(ctx);
  const findings = [];
  const passes = [];
  const pages = htmlPages(preview);
  const total = pages.length;
  const previewHost = new URL(preview.origin).host;

  // Every asset URL, with the pages that use it. Same-site stylesheets are read for url() references.
  const uses = new Map();
  const add = (url, page) => {
    if (!url) return;
    if (!uses.has(url)) uses.set(url, new Set());
    uses.get(url).add(page);
  };
  const stylesheets = new Map();
  for (const p of pages) {
    const from = pathOf(p.finalUrl);
    for (const a of p.facts.assets) {
      add(a, from);
      if (/\.css(\?|$)/i.test(a) && hostOf(a) === previewHost) {
        if (!stylesheets.has(a)) stylesheets.set(a, new Set());
        stylesheets.get(a).add(from);
      }
    }
  }
  await mapLimit([...stylesheets.keys()].slice(0, 25), 4, async (css) => {
    const r = await fetcher.get(css);
    if (r.status !== 200 || !r.body) return;
    for (const ref of cssUrls(r.body)) {
      const u = normalize(ref, css);
      if (u) for (const page of stylesheets.get(css)) add(u, `${page} (via ${pathOf(css)})`);
    }
  });

  // Files still served by the old site builder's CDN.
  const livePlatform = live && !live.error ? live.platform : null;
  const liveSiteId = live?.home?.facts?.wfSite || null;
  const foreign = [...uses.entries()]
    .map(([url, pg]) => ({ url, pages: pg, platform: platformOfAssetHost(hostOf(url)) }))
    .filter((a) => a.platform && a.platform !== preview.platform);
  if (foreign.length) {
    const platforms = [...new Set(foreign.map((a) => a.platform))];
    const pagesUsing = [...new Set(foreign.flatMap((a) => [...a.pages].map((p) => p.replace(/ \(via .*\)$/, ''))))];
    const siteIds = [...new Set(foreign.map((a) => webflowSiteIdOf(a.url)).filter(Boolean))];
    const otherIds = siteIds.filter((id) => liveSiteId && id !== liveSiteId);
    const viaCss = foreign.filter((a) => [...a.pages].some((p) => p.includes('(via ')));
    const images = foreign.filter((a) => IMAGE.test(a.url));
    const singlePage = pagesUsing.length === 1;
    const platform = platforms[0];
    const title =
      singlePage && otherIds.length
        ? `${pagesUsing[0]} loads its images from another ${platform} site`
        : singlePage
          ? `${pagesUsing[0]} still loads files from ${platform}`
          : `${plural(pagesUsing.length, 'page')} still load files from ${listText(platforms)}`;
    const idNote = otherIds.length
      ? ` under site ID ${listText(otherIds)}, a different ${platform} site from the live one${liveSiteId ? ` (${liveSiteId})` : ''}`
      : siteIds.length
        ? ` under the live site's ID (${siteIds[0]})`
        : '';
    const consequence =
      otherIds.length
        ? `They break if that site or its assets are deleted, and they skip ${stack.astro ? "Astro's" : 'the build\'s'} image optimisation.`
        : `They break when the ${platform} site is cancelled${ctx.migrating ? ' (keeping it as a rollback only delays this)' : ''}, and they skip ${stack.astro ? "Astro's" : 'the build\'s'} image optimisation.`;
    const hosts = [...new Set(foreign.map((a) => hostOf(a.url)))];
    findings.push(
      finding({
        id: 'foreign-assets',
        severity: 'P0',
        rank: 9,
        title,
        problem: `${singlePage ? `${pagesUsing[0]} has` : `${listText(pagesUsing, 3)} have`} ${plural(foreign.length, 'file reference')}${images.length && images.length < foreign.length ? ` (${images.length} images)` : images.length ? ' (images, with srcset variants)' : ''} on ${listText(hosts)}${idNote}.${viaCss.length ? ` ${viaCss.length} of them come${viaCss.length === 1 ? 's' : ''} from CSS url() rules.` : ''} ${consequence}`,
        fix: `self-host them before any ${platform} site is cancelled.`,
        prompt: [
          `Self-host every file this site loads from ${listText(hosts)}${singlePage ? ` (used on ${pagesUsing[0]})` : ''}.`,
          '',
          `1. Find every reference to ${listText(hosts.map((h) => `"${h}"`))} in src/ and public/, including srcset attributes, CSS url() rules and content files.`,
          stack.astro
            ? `2. Download each file into src/assets/ (in a folder per page) and render images with Astro's <Image> or <Picture> component, so they get resized and served as modern formats. Files that must keep a fixed URL (PDFs, the favicon) go in public/.`
            : `2. Download each file into the project's static assets and update every reference, keeping responsive srcset sizes.`,
          `3. Keep the alt text and dimensions the current markup has.`,
          '',
          `Verify: build, then grep -r ${listText(hosts.map((h) => `"${h}"`), 3)} src/ public/ dist/ returns nothing, and loading ${singlePage ? pagesUsing[0] : 'the affected pages'} with DevTools Network open shows no requests to ${hosts[0]}.`,
        ].join('\n'),
        evidence: {
          columns: ['File', 'Used on'],
          rows: foreign.slice(0, 60).map((a) => [a.url, [...a.pages].slice(0, 3).join(', ')]).concat(foreign.length > 60 ? [[`and ${foreign.length - 60} more`, '']] : []),
        },
      }),
    );
  } else if (livePlatform && livePlatform !== preview.platform) {
    passes.push(`No files load from ${livePlatform}'s CDN; the new site hosts its own.`);
  }

  // Mixed content.
  const httpsPages = pages.filter((p) => p.finalUrl.startsWith('https:'));
  if (httpsPages.length) {
    const httpsSet = new Set(httpsPages.map((p) => pathOf(p.finalUrl)));
    const mixed = [...uses.entries()].filter(([u, pg]) => u.startsWith('http:') && [...pg].some((p) => httpsSet.has(p.replace(/ \(via .*\)$/, ''))));
    if (mixed.length) {
      findings.push(
        finding({
          id: 'mixed-content',
          severity: 'P1',
          rank: 16,
          title: `${countTitle(mixed.length, 'file')} load${mixed.length === 1 ? 's' : ''} over plain HTTP`,
          problem: `${listText(mixed.map(([u]) => u), 3)}. Browsers block or warn about insecure files on HTTPS pages.`,
          fix: 'load each one over HTTPS, or self-host it.',
          prompt: `Change these references from http:// to https:// (or self-host the file if the host has no HTTPS):\n\n${mixed.slice(0, 30).map(([u]) => u).join('\n')}\n\nVerify: build, then grep -r 'src="http://' dist/ and 'url(http://' return nothing.`,
          evidence: { columns: ['File', 'Used on'], rows: mixed.slice(0, 40).map(([u, pg]) => [u, [...pg].slice(0, 3).join(', ')]) },
        }),
      );
    }
  }

  // Same-site files: status, caching, size.
  // /cdn-cgi/ is Cloudflare's own (email obfuscation, challenges), not part of the site's build.
  const own = [...uses.keys()].filter((u) => hostOf(u) === previewHost && !/^\/cdn-cgi\//.test(new URL(u).pathname)).slice(0, 400);
  const heads = await mapLimit(own, 6, async (u) => ({ u, r: await fetcher.head(u) }));
  const missingFiles = heads.filter(({ r }) => r.status >= 400 || r.status === 0);
  if (missingFiles.length) {
    findings.push(
      finding({
        id: 'assets-broken',
        severity: 'P1',
        rank: 17,
        title: `${countTitle(missingFiles.length, 'file')} the pages load ${missingFiles.length === 1 ? 'is' : 'are'} missing`,
        problem: `${listText(missingFiles.map(({ u, r }) => `${pathOf(u)} (${r.status || r.error})`), 4)}.`,
        fix: 'restore each file or remove the reference.',
        prompt: `These files are referenced by the pages but don't load:\n\n${missingFiles.slice(0, 30).map(({ u, r }) => `${pathOf(u)} (${r.status || r.error}), used on ${[...uses.get(u)].slice(0, 3).join(', ')}`).join('\n')}\n\nFind each reference, restore the file or point it at the right one, or remove it.\n\nVerify: build, then confirm each path exists in dist or is no longer referenced.`,
        evidence: { columns: ['File', 'Result', 'Used on'], rows: missingFiles.slice(0, 40).map(({ u, r }) => [pathOf(u), String(r.status || r.error), [...uses.get(u)].slice(0, 3).join(', ')]) },
      }),
    );
  }

  const hashed = heads.filter(({ u, r }) => r.status === 200 && HASHED.test(new URL(u).pathname));
  const short = hashed.filter(({ r }) => !/immutable/i.test(r.headers['cache-control'] || '') && maxAge(r.headers['cache-control']) < 30 * 86400);
  if (short.length) {
    const sampleCc = short[0].r.headers['cache-control'] || 'no Cache-Control header';
    const folder = (new URL(short[0].u).pathname.match(/^\/(_astro|_next\/static|_nuxt|_app\/immutable)\//) || [])[1];
    const rulePath = folder ? `/${folder}/*` : '/_astro/*';
    findings.push(
      finding({
        id: 'cache-short',
        severity: 'P1',
        rank: 18,
        title: 'Cache static files',
        problem: `fingerprinted files${folder ? ` in /${folder}` : ''} are served with ${sampleCc === 'no Cache-Control header' ? 'no Cache-Control header' : sampleCc}, so repeat visits and page changes re-check everything (${plural(short.length, 'file')} checked).`,
        fix: 'cache fingerprinted files for a year; their names change whenever their content does.',
        prompt:
          stack.cf || stack.netlify
            ? `Add to ${stack.headersFile}:\n\n${rulePath}\n  Cache-Control: public, max-age=31536000, immutable\n\nOnly fingerprinted build output goes under this rule; leave HTML and files in public/ on the default.\n\nVerify: after deploy, curl -sI <preview>${pathOf(short[0].u)} shows cache-control: public, max-age=31536000, immutable, and curl -sI <preview>/ doesn't.`
            : `Serve fingerprinted build files (${rulePath}) with Cache-Control: public, max-age=31536000, immutable, using ${stack.headersFile}. Leave HTML on the default.\n\nVerify: curl -sI a file under ${rulePath} on the preview shows the new header.`,
        evidence: { columns: ['File', 'Cache-Control'], rows: short.slice(0, 10).map(({ u, r }) => [pathOf(u), r.headers['cache-control'] || '(none)']) },
      }),
    );
  } else if (hashed.length) {
    passes.push(`Fingerprinted files are cached long-term (${hashed[0].r.headers['cache-control']}).`);
  }

  const heavy = heads.filter(({ u, r }) => IMAGE.test(u) && Number(r.headers['content-length'] || 0) > 400 * 1024);
  if (heavy.length) {
    findings.push(
      finding({
        id: 'images-heavy',
        severity: 'P2',
        rank: 59,
        title: `${countTitle(heavy.length, 'image')} over 400 KB`,
        where: listText([...new Set(heavy.flatMap(({ u }) => [...uses.get(u)].slice(0, 1)))], 3),
        problem: `${listText(heavy.map(({ u, r }) => `${pathOf(u)} (${Math.round(Number(r.headers['content-length']) / 1024)} KB)`), 4)}.`,
        fix: stack.astro ? "move them to src/assets/ and render them with Astro's <Image> so they're resized and converted." : 'resize and compress them, and serve WebP or AVIF.',
        evidence: { columns: ['Image', 'Size', 'Used on'], rows: heavy.slice(0, 30).map(({ u, r }) => [pathOf(u), `${Math.round(Number(r.headers['content-length']) / 1024)} KB`, [...uses.get(u)].slice(0, 2).join(', ')]) },
      }),
    );
  }

  // Undescriptive image file names (camera and screenshot defaults).
  const named = [];
  for (const p of pages) {
    for (const img of p.facts.images) {
      if (!img.src) continue;
      const file = decodeURIComponent(new URL(img.src).pathname.split('/').pop() || '');
      const stem = imageStem(img.src);
      if (CAMERA_NAME.test(stem) || /^[0-9a-f]{20,}$/i.test(stem)) named.push([file, pathOf(p.finalUrl)]);
    }
  }
  if (named.length) {
    const uniq = [...new Map(named.map((n) => [n[0], n])).values()];
    findings.push(
      finding({
        id: 'image-names',
        severity: 'P2',
        rank: 60,
        title: `${countTitle(uniq.length, 'image')} ${uniq.length === 1 ? 'has' : 'have'} a camera-default file name`,
        problem: `${listText(uniq.map((n) => `${n[0]} (${n[1]})`), 4)}. Descriptive names help image search a little and make the files easier to manage.`,
        fix: `rename ${uniq.length === 1 ? 'it' : 'them'} to describe the image (harbour-clinic-reception.jpg).`,
        where: listText([...new Set(uniq.map((n) => n[1]))], 3),
        prompt: `Rename these image files to describe what they show, in lowercase words joined by hyphens, and update every reference in the source:\n\n${uniq
          .slice(0, 20)
          .map((n) => `${n[0]} (used on ${n[1]})`)
          .join('\n')}\n\nVerify: build, then confirm the old file names no longer appear in ${stack.astro ? 'dist/' : 'the output'} and the images still load.`,
        evidence: { columns: ['File', 'On'], rows: uniq.slice(0, 30) },
      }),
    );
  }

  // Favicon.
  const home = preview.home?.facts;
  if (home) {
    const icon = home.favicon || `${preview.origin}/favicon.ico`;
    const r = await fetcher.head(icon);
    if (r.status !== 200) {
      findings.push(
        finding({
          id: home.favicon ? 'favicon-broken' : 'favicon-missing',
          severity: 'P2',
          rank: 61,
          title: home.favicon ? 'The favicon is missing' : 'There is no favicon',
          problem: home.favicon ? `the page links ${pathOf(icon)}, which returns ${r.status || r.error}.` : `there's no <link rel="icon"> and /favicon.ico returns ${r.status || r.error}, so tabs and bookmarks show a blank icon.`,
          fix: 'add the favicon (an SVG plus a 32px PNG, and a 180px apple-touch-icon) and link it from the layout.',
          prompt: `Add a favicon: put favicon.svg, favicon-32.png and apple-touch-icon.png (180x180) in public/, and link them from the shared layout's <head>. Ask me for the source logo if it isn't in the repo.\n\nVerify: build, then confirm the files are in dist and linked from the homepage.`,
        }),
      );
    }
  }

  return { findings, passes, data: { assets: uses.size, ownChecked: heads.length } };
}

export { maxAge };
