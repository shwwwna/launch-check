// Every URL that works on the live site (or is listed with --urls), requested on the new site:
// 404s, lost redirects, redirect chains, temporary redirects.
import { finding, plural, listText, countTitle, countWord } from '../findings.js';
import { htmlPages } from '../crawl.js';
import { pathOf, slashTwins, stripSlash, hostOf, slashStyle, majority } from '../util/url.js';
import { mapLimit } from '../util/limit.js';
import { suggestTarget } from '../util/similarity.js';
import { stackOf } from './stack.js';

const SKIP_EXT = /\.(css|js|mjs|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|eot)$/i;

function classify(r) {
  if (r.error && !r.status) return 'error';
  if (r.status >= 500 || !r.status) return 'error';
  if (r.status >= 400) return r.liveRedirected ? 'lost-redirect' : 'missing';
  if (r.status !== 200) return 'odd';
  if (!r.hops.length) return 'ok';
  if (r.final === '/' && stripSlash(r.path) !== '/') return 'to-home';
  if (r.hops.some((h) => [302, 303, 307].includes(h.status))) return 'temporary';
  if (r.hops.length === 1) return slashTwins(r.path, r.final) ? 'slash' : 'redirect';
  return 'chain';
}

function describeGroups(paths) {
  const groups = new Map();
  for (const p of paths) {
    const segs = stripSlash(p).split('/').filter(Boolean);
    const key = segs.length > 1 ? `/${segs[0]}/` : 'top level';
    groups.set(key, (groups.get(key) || 0) + 1);
  }
  return listText([...groups].sort((a, b) => b[1] - a[1]).map(([k, n]) => (k === 'top level' ? `${n} at the top level` : `${n} under ${k}`)));
}

const hopsText = (r) => r.hops.map((h) => `${h.status} to ${h.to}`).join(', then ');

export async function checkParity(ctx) {
  const { live, preview, fetcher, oldUrls = [] } = ctx;
  const liveOk = live && !live.error;
  if (!liveOk && !oldUrls.length) return { findings: [], passes: [], data: null };
  const stack = stackOf(ctx);
  const previewHost = new URL(preview.origin).host;
  const source = liveOk ? 'on the live site' : 'in the --urls list';

  // The old URLs: live pages that answer 200 (possibly after a redirect), or the --urls list on its own.
  const old = new Map();
  if (liveOk) {
    for (const rec of live.pages.values()) {
      if (rec.status !== 200 || rec.error) continue;
      const path = pathOf(rec.url);
      if (SKIP_EXT.test(new URL(rec.url).pathname)) continue;
      const liveRedirected = rec.chain.length > 0;
      // A live URL that only redirects to its own slash twin is normalisation, not an old page.
      if (liveRedirected && slashTwins(path, pathOf(rec.finalUrl))) continue;
      old.set(path, { path, via: [...rec.via], liveRedirected, liveFinal: pathOf(rec.finalUrl) });
    }
  } else {
    for (const path of oldUrls) if (!SKIP_EXT.test(path.split('?')[0])) old.set(path, { path, via: ['list'], liveRedirected: false, liveFinal: path });
  }

  const results = await mapLimit([...old.values()], 8, async (o) => {
    const r = await fetcher.get(preview.origin + o.path);
    const hops = r.chain.map((h) => ({ status: h.status, to: hostOf(h.location) === previewHost ? pathOf(h.location) : h.location }));
    const row = { ...o, status: r.status, error: r.error || null, hops, final: hostOf(r.finalUrl) === previewHost ? pathOf(r.finalUrl) : r.finalUrl };
    row.verdict = classify(row);
    return row;
  });

  const candidates = [...new Set(htmlPages(preview).map((p) => pathOf(p.finalUrl)))].filter((p) => p !== '/');
  const by = (v) => results.filter((r) => r.verdict === v);
  const findings = [];
  const passes = [];
  const redirectLines = [];

  // Write redirect targets in the live site's URL form (with or without a trailing slash), so they stay right
  // once the new site's URL form is made to match.
  const styleOf = (site) => majority(htmlPages(site).map((p) => slashStyle(new URL(p.finalUrl).pathname)).filter((x) => x === 'slash' || x === 'noslash'));
  const liveForm = liveOk ? styleOf(live) : null;
  const previewForm = styleOf(preview);
  const reform = liveForm && previewForm && liveForm !== previewForm;
  const inLiveForm = (p) => {
    if (!reform || p === '/' || p.includes('?')) return p;
    return liveForm === 'noslash' ? stripSlash(p) : p.endsWith('/') ? p : `${p}/`;
  };

  const missing = by('missing');
  for (const m of missing) {
    m.suggestion = suggestTarget(m.path, candidates);
    if (m.suggestion) m.suggestion.path = inLiveForm(m.suggestion.path);
  }
  if (missing.length) {
    const matched = missing.filter((m) => m.suggestion);
    const unmatched = missing.filter((m) => !m.suggestion);
    for (const m of matched) redirectLines.push(`${m.path} ${m.suggestion.path} 301`);
    const notHigh = matched.filter((m) => m.suggestion.confidence !== 'high');
    const fileLines = matched.map((m) => `${m.path} ${m.suggestion.path} 301`).join('\n');
    const fixParts = ['add 301s.'];
    if (matched.length) {
      fixParts.push(
        `The table suggests a target for ${matched.length === missing.length ? (missing.length === 1 ? 'it' : `all ${missing.length}`) : `${matched.length} of them`}${reform ? `, written ${liveForm === 'noslash' ? 'without' : 'with'} a trailing slash to match the live site's URLs` : ''}${notHigh.length ? `; check any not marked high` : ''}.`,
      );
    }
    if (unmatched.length) fixParts.push(`${unmatched.length === missing.length ? (unmatched.length === 1 ? 'It has' : 'None has') : unmatched.length === 1 ? 'One has' : `${countWord(unmatched.length)} have`} no close match, so pick ${unmatched.length === 1 ? 'its target' : 'their targets'} by hand.`);
    if (liveOk) fixParts.push("Before launch, also run GA4's top landing pages and Search Console's indexed URLs through --urls, in case older URLs exist outside the sitemap.");
    findings.push(
      finding({
        id: 'old-urls-404',
        severity: 'P0',
        dayOne: true,
        title: `${countTitle(missing.length, 'old URL')} return${missing.length === 1 ? 's' : ''} 404`,
        phrase: `${plural(missing.length, 'URL')} from the ${liveOk ? 'live site' : 'old URL list'} would return 404`,
        problem: `${plural(missing.length, 'URL')} that work${missing.length === 1 ? 's' : ''} ${source} ${missing.length === 1 ? 'has' : 'have'} no page or redirect on the new site: ${describeGroups(missing.map((m) => m.path))}. Any links or rankings they have would be lost.`,
        fix: fixParts.join(' '),
        prompt: [
          matched.length ? `Add these permanent redirects to ${stack.redirectsFile}${stack.cf || stack.netlify ? ' (one "from to 301" rule per line)' : ''}, keeping any existing rules:\n\n${fileLines}` : null,
          unmatched.length ? `${matched.length ? 'These' : 'These old URLs'} had no close match on the new site. Ask me which page each should go to before adding ${unmatched.length === 1 ? 'a rule' : 'rules'}:\n\n${unmatched.map((m) => m.path).join('\n')}` : null,
          'Verify: deploy the preview, then run curl -sI on each old URL and confirm a single 301 whose location returns 200.',
        ]
          .filter(Boolean)
          .join('\n\n'),
        evidence: {
          columns: ['Old URL', 'Found via', 'New site', 'Suggested target'],
          rows: missing.map((m) => [m.path, m.via.join(', '), String(m.status), m.suggestion ? `${m.suggestion.path} (${m.suggestion.confidence})` : 'no close match']),
        },
      }),
    );
  }

  const lost = by('lost-redirect');
  if (lost.length) {
    for (const l of lost) redirectLines.push(`${l.path} ${inLiveForm(l.liveFinal)} 301`);
    findings.push(
      finding({
        id: 'old-redirects-lost',
        severity: 'P1',
        title: `${countTitle(lost.length, 'existing redirect')} ${lost.length === 1 ? "wasn't" : "weren't"} carried over`,
        problem: `${listText(lost.map((l) => l.path))} redirect${lost.length === 1 ? 's' : ''} on the live site but return${lost.length === 1 ? 's' : ''} ${lost[0].status} on the new site, so old links and bookmarks to ${lost.length === 1 ? 'it' : 'them'} would break.`,
        fix: 'recreate each redirect with the same target as the live site.',
        prompt: `Add these permanent redirects to ${stack.redirectsFile}, matching what the live site does today:\n\n${lost.map((l) => `${l.path} ${inLiveForm(l.liveFinal)} 301`).join('\n')}\n\nVerify: on the preview, each old URL returns a single 301 to a page that returns 200.`,
        evidence: { columns: ['Old URL', 'Live site sends it to', 'New site'], rows: lost.map((l) => [l.path, l.liveFinal, String(l.status)]) },
      }),
    );
  }

  const temporary = by('temporary');
  if (temporary.length) {
    findings.push(
      finding({
        id: 'redirects-temporary',
        severity: 'P1',
        title: `${countTitle(temporary.length, 'old URL')} use${temporary.length === 1 ? 's' : ''} a temporary redirect`,
        problem: `${temporary.length === 1 ? `${temporary[0].path} redirects with a ${hopsText(temporary[0])}` : listText(temporary.map((t) => `${t.path} (${hopsText(t)})`))}. A ${temporary[0].hops.find((h) => h.status !== 301 && h.status !== 308)?.status || 302} tells search engines the move is temporary, so the old URL keeps its place and the new page doesn't inherit it.`,
        fix: temporary.length === 1 ? 'make it a 301.' : 'make each one a 301.',
        prompt: `In ${stack.redirectsFile}, make these redirects permanent (301): ${temporary.map((t) => t.path).join(', ')}.\n\nVerify: curl -sI each old URL on the preview and confirm the first response is a 301.`,
        evidence: { columns: ['Old URL', 'Hops', 'Ends at'], rows: temporary.map((t) => [t.path, hopsText(t), t.final]) },
      }),
    );
  }

  const chains = by('chain');
  if (chains.length) {
    const slashHop = chains.some((c) => c.hops.some((h, i) => i > 0 && slashTwins(c.hops[i - 1].to, h.to)));
    findings.push(
      finding({
        id: 'redirect-chains',
        severity: 'P1',
        title: `${countTitle(chains.length, 'old URL')} redirect${chains.length === 1 ? 's' : ''} more than once`,
        problem: `${chains.length === 1 ? `${chains[0].path} redirects ${chains[0].hops.length === 2 ? 'twice' : `${chains[0].hops.length} times`}: ${hopsText(chains[0])}` : listText(chains.map((c) => `${c.path} (${hopsText(c)})`))}. Each extra hop costs time and some link value.${slashHop ? ' The last hop only adds or removes a trailing slash.' : ''}`,
        fix: `point ${chains.length === 1 ? 'the redirect' : 'each redirect'} straight at the final URL.${slashHop ? ' Fixing the trailing-slash behaviour removes the extra hop too.' : ''}`,
        prompt: `In ${stack.redirectsFile}, point these redirects straight at their final URL:\n\n${chains.map((c) => `${c.path} ${inLiveForm(c.final)} 301`).join('\n')}\n\nVerify: each old URL now returns one 301 to a page that returns 200.`,
        evidence: { columns: ['Old URL', 'Hops', 'Ends at'], rows: chains.map((c) => [c.path, hopsText(c), c.final]) },
      }),
    );
  }

  const home = by('to-home');
  if (home.length) {
    findings.push(
      finding({
        id: 'redirects-to-home',
        severity: 'P2',
        rank: 30,
        title: `${countTitle(home.length, 'old URL')} redirect${home.length === 1 ? 's' : ''} to the homepage`,
        where: listText(home.map((h) => h.path), 3),
        problem: `${listText(home.map((h) => h.path))}. Google treats a blanket redirect to the homepage as a soft 404, so the old page's ranking is lost anyway.`,
        fix: 'send each to the closest matching page, or let it 404 if nothing matches.',
        evidence: { columns: ['Old URL'], rows: home.map((h) => [h.path]) },
      }),
    );
  }

  const errors = [...by('error'), ...by('odd')];
  if (errors.length) {
    findings.push(
      finding({
        id: 'old-urls-error',
        severity: 'P1',
        title: `${countTitle(errors.length, 'old URL')} fail${errors.length === 1 ? 's' : ''} on the new site`,
        problem: `${listText(errors.map((e) => `${e.path} (${e.status || e.error})`))}. This can be a server error or a timeout; run the check again to rule out a blip.`,
        fix: 'open each one on the preview and fix the page or the route.',
        evidence: { columns: ['Old URL', 'Result'], rows: errors.map((e) => [e.path, String(e.status || e.error)]) },
      }),
    );
  }

  const fine = results.filter((r) => ['ok', 'slash', 'redirect'].includes(r.verdict));
  if (results.length) {
    const viaRedirect = by('slash').length + by('redirect').length;
    passes.push(`${fine.length} of ${results.length} old URLs resolve on the new site (${by('ok').length} directly${viaRedirect ? `, ${viaRedirect} through one permanent redirect` : ''}).`);
  }

  // What changed between the live page and its replacement, for pages that still resolve.
  const changes = [];
  if (liveOk) {
    const previewByFinal = new Map(htmlPages(preview).map((p) => [pathOf(p.finalUrl), p]));
    const livePages = new Map([...live.pages.values()].filter((r) => r.facts).map((r) => [pathOf(r.url), r]));
    const same = (x, y) => String(x || '').trim() === String(y || '').trim();
    for (const r of fine) {
      const a = livePages.get(r.path)?.facts;
      const b = previewByFinal.get(r.final)?.facts;
      if (!a || !b) continue;
      if (!same(a.title, b.title)) changes.push([r.path, 'Title', a.title || '(none)', b.title || '(none)']);
      if (!same(a.metaDescription, b.metaDescription)) changes.push([r.path, 'Description', a.metaDescription || '(none)', b.metaDescription || '(none)']);
      if (!same(a.h1s[0], b.h1s[0])) changes.push([r.path, 'H1', a.h1s[0] || '(none)', b.h1s[0] || '(none)']);
    }
  }

  return { findings, passes, data: { results, redirectLines, changes: changes.slice(0, 300), oldCount: results.length, oldPaths: results.map((r) => r.path) } };
}
