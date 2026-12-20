// Lighthouse scores against the budget, and the specific insights behind a slow mobile score.
import { finding, listText } from '../findings.js';
import { stackOf } from './stack.js';

const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
const kib = (b) => `${Math.round(b / 1024)} KiB`;
const msText = (ms) => `${Math.round(ms).toLocaleString('en-US')} ms`;

// Plain titles and fixes for the Lighthouse 13 insights worth acting on. p1: matters when mobile speed misses the budget.
const INSIGHTS = {
  'render-blocking-insight': { p1: true, title: 'Stylesheets and scripts hold back the first paint', fix: 'inline the critical CSS, and load other stylesheets and scripts without blocking.' },
  'third-parties-insight': { p1: true, title: 'Third-party scripts slow the page', fix: 'remove what you can, and load the rest after the page is usable (on interaction or when scrolled into view).' },
  'image-delivery-insight': { p1: true, title: 'Images are bigger than they need to be', fix: 'serve each image at the size it is shown, in WebP or AVIF.' },
  'lcp-discovery-insight': { p1: true, title: 'The main image is found late', fix: 'make the largest image a plain <img> in the HTML with fetchpriority="high", not lazy-loaded or set by CSS or JavaScript.' },
  'lcp-breakdown-insight': { p1: true, title: 'The largest element appears late', fix: 'show the hero without waiting for JavaScript, fonts or animations.' },
  'cls-culprits-insight': { p1: true, title: 'The layout shifts while loading', fix: 'reserve space for images, embeds and late content (width and height, aspect-ratio, min-height).' },
  'font-display-insight': { p1: true, title: 'Text waits for web fonts', fix: 'use font-display: swap and preload the main text font as woff2.' },
  'unused-javascript': { p1: true, title: 'Unused JavaScript is downloaded', fix: 'load scripts only on the pages and at the moment they are needed.' },
  'document-latency-insight': { p1: true, title: 'The HTML is slow to arrive', fix: 'serve the HTML from the CDN cache with compression, without redirects.' },
  'viewport-insight': { p1: true, title: 'Taps are delayed on phones', fix: 'add a width=device-width viewport meta tag.' },
  'legacy-javascript-insight': { title: 'Old-browser JavaScript is shipped to modern browsers', fix: 'drop polyfills and transpilation for browsers the site no longer supports.' },
  'duplicated-javascript-insight': { title: 'The same JavaScript is downloaded twice', fix: 'load each library once.' },
  'dom-size-insight': { title: 'The page has a very large DOM', fix: 'render long lists and hidden variants only when needed.' },
  'network-dependency-tree-insight': { title: 'Requests wait on each other', fix: 'preload or preconnect the critical chain, and avoid fonts loaded from CSS loaded from CSS.' },
  'modern-http-insight': { title: 'Some files are served over HTTP/1.1', fix: 'serve them from a host with HTTP/2 or HTTP/3, or self-host them.' },
  'unminified-css': { title: 'CSS is not minified', fix: 'minify CSS in the build.' },
  'unminified-javascript': { title: 'JavaScript is not minified', fix: 'minify JavaScript in the build.' },
  'unused-css-rules': { title: 'Unused CSS is downloaded', fix: 'remove unused styles, or split CSS per page.' },
  'total-byte-weight': { title: 'The page is heavy', fix: 'cut the largest files first.' },
  'bootup-time': { title: 'JavaScript takes long to run', fix: 'defer or remove the most expensive scripts.' },
  'mainthread-work-breakdown': { title: 'The main thread is busy while loading', fix: 'defer scripts that are not needed for the first view.' },
  'long-tasks': { title: 'Long tasks block interaction', fix: 'split or defer the scripts behind them.' },
  'non-composited-animations': { title: 'Animations are not GPU-friendly', fix: 'animate transform and opacity only.' },
  'unsized-images': { title: 'Images have no width and height', fix: 'set width and height on every image.' },
  'bf-cache': { title: 'Back and forward navigation reloads the page', fix: 'remove unload handlers and Cache-Control: no-store on HTML.' },
};

// Item labels without the preview's own origin: /_astro/site.css rather than https://x.pages.dev/_astro/site.css.
let ownOrigin = null;
const shortLabel = (label) => {
  const text = ownOrigin && label.startsWith(ownOrigin) ? label.slice(ownOrigin.length) || '/' : label.replace(/^https?:\/\//, '');
  return text.slice(0, 70);
};

function itemsText(a, n = 3) {
  return listText(
    a.items
      .slice(0, n)
      .map((it) => `${shortLabel(it.label)}${it.ms ? ` (${msText(it.ms)})` : it.bytes ? ` (${kib(it.bytes)})` : ''}`)
      .filter(Boolean),
    n,
  );
}

export async function checkLighthouse(ctx) {
  const { lighthouse, options = {}, findingsSoFar = [], indexing } = ctx;
  const findings = [];
  const passes = [];
  if (!lighthouse) return { findings, passes };
  const stack = stackOf(ctx);
  const budget = options.budget ?? 80;
  const mobile = lighthouse.mobile && !lighthouse.mobile.error ? lighthouse.mobile : null;
  const desktop = lighthouse.desktop && !lighthouse.desktop.error ? lighthouse.desktop : null;
  const errors = ['mobile', 'desktop'].filter((k) => lighthouse[k]?.error).map((k) => `${k}: ${lighthouse[k].error}`);
  if (!mobile && !desktop) return { findings, passes, data: { errors } };

  const perf = mobile?.scores.performance;
  const slow = perf != null && perf < budget;
  ownOrigin = ctx.preview?.origin || null;
  if (mobile && perf != null) {
    const m = mobile.metrics;
    const parts = [m.lcp?.value != null && `LCP ${seconds(m.lcp.value)}`, m.tbt?.value != null && `total blocking time ${msText(m.tbt.value)}`, m.cls?.value != null && `CLS ${m.cls.value.toFixed(2)}`].filter(Boolean);
    if (slow) {
      const top = mobile.perf.filter((a) => INSIGHTS[a.id]?.p1).sort((a, b) => (b.savingsMs || 0) - (a.savingsMs || 0)).slice(0, 3);
      findings.push(
        finding({
          id: 'lh-mobile-speed',
          severity: 'P1',
          rank: 1,
          title: `Mobile speed scores ${perf} against a target of ${budget}`,
          phrase: `mobile speed scores ${perf}`,
          problem: `Lighthouse mobile on the homepage: Performance ${perf}, ${listText(parts)}. Targets: Performance ${budget} or higher, LCP under 2.5 s, total blocking time under 200 ms.${top.length ? ` The biggest causes: ${listText(top.map((a) => INSIGHTS[a.id].title.toLowerCase()))}.` : ''}`,
          fix: 'work through the speed items below in order, re-running Lighthouse after each.',
          prompt: null,
          promptNote: 'No prompt of its own: each speed item below has one.',
          evidence: { columns: ['Metric', 'Mobile', 'Desktop'], rows: [['Performance', String(perf), String(desktop?.scores.performance ?? '')], ...['lcp', 'fcp', 'tbt', 'cls', 'si'].map((k) => [k.toUpperCase(), mobile.metrics[k]?.display || '', desktop?.metrics[k]?.display || ''])] },
        }),
      );
    } else {
      passes.push(`Mobile performance scores ${perf}, within the budget of ${budget}.`);
    }
  }

  // Specific insights from the mobile run.
  const hasCache = findingsSoFar.some((f) => f.id === 'cache-short');
  for (const a of mobile?.perf || []) {
    const info = INSIGHTS[a.id];
    if (!info) continue;
    if (a.id === 'cache-insight') continue;
    if (a.id === 'viewport-insight' && findingsSoFar.some((f) => f.id === 'viewport-missing')) continue;
    // Within budget, only insights worth the work: a real time or size saving.
    if (!slow && (a.savingsMs || 0) < 300 && (a.savingsBytes || 0) < 100 * 1024) continue;
    const severity = info.p1 && slow ? 'P1' : 'P2';
    const saving = [a.savingsMs ? `about ${msText(a.savingsMs)}` : null, a.savingsBytes ? kib(a.savingsBytes) : null].filter(Boolean).join(', ');
    findings.push(
      finding({
        id: `lh-${a.id}`,
        severity,
        rank: severity === 'P1' ? 2 + Math.max(0, 5000 - (a.savingsMs || 0)) / 1000 : 81,
        title: info.title,
        where: a.items.length ? itemsText(a, 2) : 'homepage',
        problem: `${a.display ? `${a.display}. ` : ''}${a.items.length ? `Lighthouse mobile points at ${itemsText(a)}.` : `Lighthouse mobile flags "${a.title}".`}${saving ? ` Estimated saving: ${saving}.` : ''}`,
        fix: info.fix,
        prompt: `Lighthouse (mobile, homepage) reports "${a.title}"${saving ? ` with an estimated saving of ${saving}` : ''}.${a.items.length ? ` It points at:\n\n${a.items.map((it) => `${shortLabel(it.label)}${it.ms ? ` (${msText(it.ms)})` : ''}${it.bytes ? ` (${kib(it.bytes)})` : ''}`).join('\n')}\n\n` : ' '}Fix it: ${info.fix} Keep the page looking the same.\n\nVerify: build and run npx lighthouse <preview url> --only-categories=performance before and after, and report the change in this audit and in the Performance score.`,
        evidence: a.items.length ? { columns: ['Item', 'Time', 'Size'], rows: a.items.map((it) => [shortLabel(it.label), it.ms ? msText(it.ms) : '', it.bytes ? kib(it.bytes) : '']) } : null,
      }),
    );
  }
  const cacheAudit = (mobile?.perf || []).find((a) => a.id === 'cache-insight');
  if (cacheAudit && !hasCache) {
    findings.push(
      finding({
        id: 'cache-short',
        severity: 'P1',
        rank: 18,
        title: 'Cache static files',
        problem: `Lighthouse reports short cache lifetimes${cacheAudit.items.length ? ` for ${itemsText(cacheAudit)}` : ''}, so repeat visits download files again.`,
        fix: 'cache fingerprinted files for a year.',
        prompt: stack.cf || stack.netlify ? `Add to ${stack.headersFile}:\n\n/_astro/*\n  Cache-Control: public, max-age=31536000, immutable\n\nVerify: after deploy, curl -sI a file under /_astro/ on the preview shows that header.` : null,
      }),
    );
  }

  // Other categories.
  const cat = (key, label, threshold, severity, id, skip = [], skipReason = null) => {
    const run = mobile || desktop;
    const score = run.scores[key];
    const list = (key === 'accessibility' ? run.accessibility : key === 'seo' ? run.seo : run.bestPractices).filter((a) => !skip.includes(a.id));
    if (score == null) return;
    if (score >= threshold) {
      passes.push(`${label} scores ${score}.`);
      return;
    }
    if (!list.length) {
      if (skipReason) passes.push(`${label} scores ${score} only because ${skipReason}.`);
      return;
    }
    findings.push(
      finding({
        id,
        severity,
        rank: severity === 'P1' ? 35 : 82,
        title: `${label} scores ${score}`,
        where: listText(list.slice(0, 3).map((a) => a.title)),
        problem: `Lighthouse flags ${listText(list.slice(0, 5).map((a) => `"${a.title}"${a.count ? ` (${a.count})` : ''}`), 5)}.`,
        fix: 'fix each flagged item; the evidence lists the elements.',
        prompt: `Lighthouse ${label} on the homepage flags these audits:\n\n${list
          .slice(0, 8)
          .map((a) => `${a.title}${a.items.length ? `: ${a.items.map((it) => it.label).slice(0, 4).join('; ')}` : ''}`)
          .join('\n')}\n\nFix each one without changing the design, except where contrast needs a colour change: then propose the nearest colour that passes and ask me.\n\nVerify: run npx lighthouse <preview url> --only-categories=${key} and report the new score.`,
        evidence: { columns: ['Audit', 'Elements'], rows: list.map((a) => [a.title, a.items.map((it) => it.label).slice(0, 3).join('; ')]) },
      }),
    );
  };
  const consoleReported = findingsSoFar.some((f) => ['console-errors', 'page-errors', 'widget-blank', 'widget-blank-page'].includes(f.id));
  cat('accessibility', 'Accessibility', 90, 'P1', 'lh-accessibility');
  cat('best-practices', 'Best practices', 90, 'P2', 'lh-best-practices', consoleReported ? ['errors-in-console'] : [], 'of the console errors reported above');
  cat('seo', 'SEO', 90, 'P1', 'lh-seo', indexing?.headerNoindex ? ['is-crawlable'] : [], 'the preview is set to noindex, which is right for a preview');

  return {
    findings,
    passes,
    data: {
      errors,
      version: mobile?.version || desktop?.version || null,
      table: ['performance', 'accessibility', 'best-practices', 'seo'].map((k) => ({ key: k, mobile: mobile?.scores[k] ?? null, desktop: desktop?.scores[k] ?? null })),
      metrics: mobile?.metrics || null,
      budget,
    },
  };
}
