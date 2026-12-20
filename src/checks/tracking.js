// Analytics and ad tags: what the live site runs, what the preview runs, and what would stop at launch.
import { finding, plural, listText, listOr, wherePages, countTitle } from '../findings.js';
import { htmlPages } from '../crawl.js';
import { trackingLabel, TRACKING_LABELS } from '../tracking.js';
import { pathOf } from '../util/url.js';
import { mapLimit } from '../util/limit.js';
import { stackOf } from './stack.js';

const key = (t) => `${t.type}:${t.id}`;

// How a tag reads inside a sentence ("Do not add gtag.js or the Meta Pixel directly").
const IN_SENTENCE = { ga4: 'gtag.js', 'meta-pixel': 'the Meta Pixel', tiktok: 'the TikTok Pixel', linkedin: 'the LinkedIn Insight Tag', 'google-ads': 'the Google Ads tag' };
const inSentence = (t) => IN_SENTENCE[t.type] || TRACKING_LABELS[t.type] || t.type;
// Names as they read in a list of tags: "GA4 and the Meta Pixel".
const NAMED = { 'meta-pixel': 'the Meta Pixel', tiktok: 'the TikTok Pixel', linkedin: 'the LinkedIn Insight Tag' };
const named = (t) => NAMED[t.type] || TRACKING_LABELS[t.type] || t.type;

function collect(site) {
  const map = new Map();
  const pages = htmlPages(site);
  for (const p of pages) {
    for (const t of p.facts.tracking) {
      if (!map.has(key(t))) map.set(key(t), { ...t, pages: new Set() });
      map.get(key(t)).pages.add(pathOf(p.finalUrl));
    }
  }
  return { tags: map, pages };
}

// Fetch a published GTM container and return its JS, or null when it can't be reached.
async function gtmContainer(fetcher, id) {
  const r = await fetcher.get(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(id)}`);
  return r.status === 200 && r.body ? r.body : null;
}

export async function checkTracking(ctx) {
  const { live, preview, fetcher } = ctx;
  const stack = stackOf(ctx);
  const findings = [];
  const passes = [];
  const P = collect(preview);
  const L = live && !live.error ? collect(live) : null;

  const previewGtm = [...P.tags.values()].filter((t) => t.type === 'gtm');
  const containers = new Map();
  await mapLimit(previewGtm, 3, async (t) => containers.set(t.id, await gtmContainer(fetcher, t.id)));
  const reachable = [...containers.values()].some(Boolean);
  const insideGtm = (id) => [...containers.entries()].find(([, js]) => js && js.includes(id))?.[0] || null;

  if (L) {
    const liveTags = [...L.tags.values()].filter((t) => t.type !== 'ua');
    const missing = [];
    const unverified = [];
    const viaGtm = [];
    for (const t of liveTags) {
      if (P.tags.has(key(t))) continue;
      const container = insideGtm(t.id);
      if (container) viaGtm.push({ ...t, container });
      else if (previewGtm.length && !reachable && t.type !== 'gtm') unverified.push(t);
      else missing.push(t);
    }

    if (missing.length) {
      const all = missing.length === liveTags.length && P.tags.size === 0;
      const liveGtm = liveTags.find((t) => t.type === 'gtm');
      const webflow = live.platform === 'Webflow';
      const nonGtm = missing.filter((t) => t.type !== 'gtm');
      const integrationNote =
        webflow && nonGtm.some((t) => ['ga4', 'meta-pixel'].includes(t.type))
          ? ` On Webflow, GA4 and the Meta Pixel are often added through the built-in integrations (Site settings > Integrations) rather than custom code; if so, copying the custom code won't bring them across.`
          : '';
      const gtmId = liveGtm?.id || previewGtm[0]?.id;
      const prompt = gtmId
        ? `Add Google Tag Manager container ${gtmId} to every page: the script as high in the <head> as possible, and the noscript iframe immediately after <body> opens. Keep the container ID in one constant in the site config. Do not add ${listOr([...new Set(nonGtm.map(inSentence))])} directly; ${nonGtm.length === 1 ? 'it' : 'they'} will be configured inside GTM.\n\nVerify: build, then confirm ${gtmId} appears once in the head and once in the noscript on ${listText(['the homepage', ...samplePages(P.pages)])}.`
        : `Add these tags to the shared layout so they load on every page, with IDs kept in one constant in the site config:\n\n${missing.map((t) => `${trackingLabel(t)}`).join('\n')}\n\nLoad them after the main content (async), and put the Meta Pixel's noscript image right after <body> opens.\n\nVerify: build, then confirm each ID appears exactly once on ${listText(['the homepage', ...samplePages(P.pages)])}.`;
      findings.push(
        finding({
          id: 'tracking-missing',
          severity: 'P0',
          rank: 2,
          dayOne: true,
          title: all ? 'Analytics would stop at launch' : `${listText(missing.map((t) => TRACKING_LABELS[t.type] || t.type))} would stop at launch`,
          phrase: all ? 'analytics would stop' : `${listText(missing.map((t) => TRACKING_LABELS[t.type] || t.type))} would stop`,
          problem: `the live site runs ${listText(liveTags.map((t) => `${named(t)} (${t.id})`))}.${integrationNote} ${all ? 'The new site has no tracking at all.' : `The new site is missing ${listText(missing.map(trackingLabel))}.`}`,
          fix: gtmId
            ? `add GTM only. Then, in GTM, make sure ${listText([...new Set(nonGtm.map(named))]) || 'each tag'} ${nonGtm.length === 1 ? 'fires' : 'each fire'} once on every page, and publish the container. Check GTM before launch so nothing fires twice.`
            : 'add the same tags to the shared layout, then check each fires once per page.',
          prompt,
          evidence: {
            columns: ['Tag', 'Live site', 'Preview'],
            rows: [...liveTags.map((t) => [trackingLabel(t), `${t.pages.size} ${t.pages.size === 1 ? 'page' : 'pages'}`, P.tags.has(key(t)) ? 'present' : viaGtm.some((v) => v.id === t.id) ? 'inside GTM' : 'missing'])],
          },
        }),
      );
    }

    if (unverified.length) {
      findings.push(
        finding({
          id: 'tracking-unverified',
          severity: 'P1',
          rank: 10,
          title: `Check that ${listText(unverified.map((t) => TRACKING_LABELS[t.type] || t.type))} fire${unverified.length === 1 ? 's' : ''} through GTM`,
          problem: `the live site loads ${listText(unverified.map(trackingLabel))} directly. The preview has GTM (${listText(previewGtm.map((t) => t.id))}) but not these tags, and this run couldn't download the GTM container to see whether they're configured inside it.`,
          fix: `open GTM Preview mode on the preview and confirm each tag fires once on page view.`,
        }),
      );
    }

    // Tags hard-coded on the page and also inside GTM count twice.
    const double = [...P.tags.values()].filter((t) => t.type !== 'gtm' && insideGtm(t.id));
    if (double.length) {
      findings.push(
        finding({
          id: 'tracking-double',
          severity: 'P1',
          rank: 11,
          title: `${listText(double.map((t) => TRACKING_LABELS[t.type] || t.type))} would count twice`,
          problem: `${listText(double.map(trackingLabel))} ${double.length === 1 ? 'is' : 'are'} on the page directly and also configured inside GTM ${listText([...new Set(double.map((t) => insideGtm(t.id)))])}, so each visit is recorded twice.`,
          fix: 'keep the GTM version and remove the hard-coded tag.',
          prompt: `Remove the directly embedded ${listText(double.map(trackingLabel))} from the source; ${double.length === 1 ? 'it is' : 'they are'} already configured in GTM.\n\nVerify: build, then confirm ${double.map((t) => t.id).join(', ')} no longer appear in dist, while the GTM snippet does.`,
        }),
      );
    }

    if (viaGtm.length) passes.push(`${listText(viaGtm.map(trackingLabel))} ${viaGtm.length === 1 ? 'fires' : 'fire'} through GTM on the preview, as on the live site.`);
    const kept = liveTags.filter((t) => P.tags.has(key(t)));
    if (kept.length && !missing.length) passes.push(`All live tracking carries over: ${listText(kept.map(trackingLabel))}.`);
    const ua = [...L.tags.values()].filter((t) => t.type === 'ua');
    if (ua.length) passes.push(`The live site still loads ${listText(ua.map((t) => t.id))} (Universal Analytics); Google stopped processing it in July 2024, so it isn't needed on the new site.`);

    // Cookie consent present on live but gone from the preview.
    const liveConsent = new Set(L.pages.flatMap((p) => p.facts.consent));
    const previewConsent = new Set(P.pages.flatMap((p) => p.facts.consent));
    if (liveConsent.size && !previewConsent.size) {
      findings.push(
        finding({
          id: 'consent-missing',
          severity: 'P1',
          rank: 12,
          title: 'The cookie banner is missing',
          problem: `the live site uses ${listText([...liveConsent])} for cookie consent; the preview has no consent tool${P.tags.size ? ', while it still loads tracking' : ''}.`,
          fix: 'add the consent tool back and make sure tracking waits for consent where required.',
          prompt: `Add ${[...liveConsent][0]} to the shared layout, configured as on the live site. If the site uses GTM, set up Consent Mode so tags wait for the visitor's choice.\n\nVerify: in a private window, load the homepage, confirm the banner appears and no analytics requests are sent before accepting.`,
        }),
      );
    }
  } else if (!P.tags.size) {
    findings.push(
      finding({
        id: 'tracking-none',
        severity: 'P1',
        rank: 13,
        title: 'The site has no analytics',
        problem: 'no analytics or ad tags were found on any page, so visits and enquiries go unmeasured.',
        fix: 'add the agreed analytics (GA4 through GTM, or a privacy-friendly tool) before launch.',
      }),
    );
  }

  // Pages missing tags the rest of the site has (a layout that skips them).
  const common = [...P.tags.values()].filter((t) => t.pages.size >= Math.max(2, P.pages.length * 0.5));
  const gaps = common
    .map((t) => ({ t, without: P.pages.map((p) => pathOf(p.finalUrl)).filter((p) => !t.pages.has(p)) }))
    .filter((g) => g.without.length);
  if (gaps.length) {
    const without = [...new Set(gaps.flatMap((g) => g.without))];
    findings.push(
      finding({
        id: 'tracking-partial',
        severity: 'P1',
        rank: 14,
        title: `${countTitle(without.length, 'page')} ${without.length === 1 ? 'is' : 'are'} missing tracking`,
        problem: `${listText(gaps.map((g) => trackingLabel(g.t)))} ${gaps.length === 1 ? 'is' : 'are'} missing ${wherePages(without, P.pages.length)}, probably a layout that doesn't include the tag.`,
        fix: 'load tracking from the one layout every page uses.',
        evidence: { columns: ['Page without tracking'], rows: without.slice(0, 40).map((p) => [p]) },
      }),
    );
  }

  const previewUa = [...P.tags.values()].filter((t) => t.type === 'ua');
  if (previewUa.length) {
    findings.push(
      finding({
        id: 'tracking-ua',
        severity: 'P2',
        rank: 55,
        title: 'Universal Analytics code is still on the new site',
        problem: `${listText(previewUa.map((t) => t.id))} is Universal Analytics, which Google stopped processing in July 2024. It adds weight and records nothing.`,
        fix: 'remove it.',
        prompt: `Remove the Universal Analytics code (${previewUa.map((t) => t.id).join(', ')}) from the source.\n\nVerify: build, then grep -r "UA-" dist/ finds no analytics IDs.`,
      }),
    );
  }

  const consentOf = (site) => (site ? [...new Set(site.pages.flatMap((p) => p.facts.consent))] : null);
  return {
    findings,
    passes,
    data: {
      live: L ? [...L.tags.values()].map(({ pages, ...t }) => ({ ...t, pages: pages.size })) : null,
      preview: [...P.tags.values()].map(({ pages, ...t }) => ({ ...t, pages: pages.size })),
      liveConsent: consentOf(L),
      previewConsent: consentOf(P),
      stack: stack.hostName,
    },
  };
}

function samplePages(pages) {
  const paths = pages.map((p) => pathOf(p.finalUrl)).filter((p) => p !== '/');
  const contact = paths.find((p) => /contact/i.test(p));
  const deep = paths.find((p) => p.split('/').filter(Boolean).length > 1 && p !== contact);
  const picked = [contact, deep].filter(Boolean);
  return picked.length ? picked : paths.slice(0, 1);
}
