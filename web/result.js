// What a visitor is told about a scan. Shared by the scan server and the Cloudflare Worker, so no Node imports.
export const TOP = 3;

const hostOf = (url) => new URL(url).host;

// What a visitor may see: the count of blockers and the first three, without the fixes. Anything left out here never
// leaves the server, so the page's source doesn't give away the full report.
export function freeResult(result, { maxPages }) {
  const by = (sev) => result.findings.filter((f) => f.severity === sev);
  const blockers = by('P0');
  const notes = [];
  const crawled = result.meta.urlsCrawled;
  if (crawled.live >= maxPages || crawled.preview >= maxPages) notes.push(`This scan reads up to ${maxPages} addresses on each site, and one of these has more. There may be blockers on the rest.`);
  if (!result.meta.ran.render) notes.push("The new site couldn't be opened in a browser, so blank sections weren't checked.");
  if (!result.meta.ran.dns) notes.push("The domain's DNS records couldn't be checked.");
  if (result.errors.some((e) => /^The \w+ check failed/.test(e))) notes.push("One group of checks didn't finish, so this list may be incomplete.");
  return {
    old: hostOf(result.meta.liveOrigin),
    new: hostOf(result.meta.previewOrigin),
    blockers: blockers.length,
    later: by('P1').length + by('P2').length,
    top: blockers.slice(0, TOP).map((f) => ({ title: f.title, problem: f.problem, dayOne: f.dayOne })),
    pages: result.meta.pages,
    notes,
  };
}

// Turns the engine's reason ("403 (forbidden, ...) from https://...") into a sentence for the visitor.
function cantOpen(which, url, reason) {
  const host = hostOf(url);
  const said = String(reason).replace(/ from https?:.*$/, '');
  if (/^40[13]/.test(said)) return `The ${which} site (${host}) refused the scan. It may have a password or bot protection. Turn that off for a few minutes, then scan again.`;
  // 52x and 530 are Cloudflare saying it couldn't reach the site.
  if (/^5(?!2\d|30)\d\d/.test(said)) return `The ${which} site (${host}) answered with an error (${said}). Check that it opens in your browser, then scan again.`;
  return `The ${which} site (${host}) didn't answer. Check that the address opens in your browser, then scan again.`;
}

export const noSuchSite = (which, host) => `There's no site at ${host}. Check the spelling of the ${which} site's address.`;

const TOO_BIG = 'These sites are too big for the free scan.';

// run(): starts the engine. full(): whether the scan hit its size limit. Returns { result, warn } or { error }; throws when
// the fault is ours.
export async function answer(job, run, { maxPages, full }) {
  try {
    const result = await run();
    if (full()) return { error: TOO_BIG };
    const live = result.errors.find((e) => e.startsWith('Live site: '));
    if (live) return { error: cantOpen('current', job.old, live.slice('Live site: '.length)) };
    if (new URL(result.meta.liveOrigin).origin === new URL(result.meta.previewOrigin).origin) return { error: `Both addresses lead to ${hostOf(result.meta.liveOrigin)}. The new site may already be live, so there's nothing to compare.` };
    // warn is for the log: what the engine couldn't do, such as opening the browser.
    return { result: freeResult(result, { maxPages }), warn: result.errors.join('; ') };
  } catch (e) {
    if (full()) return { error: TOO_BIG };
    const m = /^Couldn't load the preview: (.*)/.exec(e.message);
    if (m) return { error: cantOpen('new', job.new, m[1]) };
    throw e;
  }
}
