// Finding shape, ordering and small text helpers shared by the checks.

export const ORDER = { P0: 0, P1: 1, P2: 2 };

export const PRIORITY_MEANING = {
  P0: 'before the DNS switch',
  P1: 'launch week or the fortnight after',
  P2: 'ongoing',
};

// Order inside each priority, lower first. P0: what loses leads, data or rankings on day one, then what breaks
// later or misleads. P1: what visitors see, then what search engines see, then measurement.
// Lighthouse insights rank themselves by estimated saving.
export const RANK = {
  'form-cant-send': 1, 'tracking-missing': 2, 'old-urls-404': 3, 'noindex-header': 4, 'noindex-in-html': 4.1, 'robots-blocks-all': 5,
  'url-style-change': 6, 'canonical-preview-host': 7, 'sitemap-preview-host': 7.5, 'foreign-assets': 8, 'dns-apex-old-platform': 9,
  'preview-indexable': 10, 'widget-blank': 11, 'placeholder-text': 12,
  'lh-mobile-speed': 1, 'cache-short': 18,
  'webflow-ix-hidden': 21, 'widget-blank-page': 22, 'page-errors': 23, 'console-errors': 23.1, 'mobile-overflow': 24, 'viewport-missing': 25,
  'form-missing': 26, 'failed-requests': 27, 'assets-broken': 28, 'mixed-content': 29,
  'old-redirects-lost': 30, 'redirects-temporary': 31, 'redirect-chains': 32, 'old-urls-error': 33, 'links-broken': 34, 'soft-404': 35,
  'canonical-foreign': 36, 'canonical-redirects': 37, 'sitemap-missing': 38, 'sitemap-foreign-host': 38.5, 'sitemap-bad-urls': 39,
  'url-style-mixed': 40, 'url-duplicates': 41, 'url-other-form-404': 42, 'noindex-some-pages': 43,
  'tracking-unverified': 44, 'tracking-double': 45, 'consent-missing': 46, 'tracking-none': 47, 'tracking-partial': 48,
  'lh-accessibility': 55, 'lh-seo': 56,
};

// id: stable check id. phrase: lower-case clause for the summary sentence.
// dayOne: loses leads, data or rankings at launch. where: short location for the P2 table.
export function finding(f) {
  if (!f.id || !f.severity || !f.title) throw new Error(`finding needs id, severity and title: ${JSON.stringify(f)}`);
  const rank = f.id === 'placeholder-text' && f.severity === 'P1' ? 20 : RANK[f.id] ?? f.rank ?? 50;
  return { phrase: null, dayOne: false, problem: '', fix: '', prompt: null, promptNote: null, evidence: null, where: null, ...f, rank };
}

export function sortFindings(list) {
  const sorted = [...list].sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || a.rank - b.rank || a.title.localeCompare(b.title));
  const n = { P0: 0, P1: 0, P2: 0 };
  for (const f of sorted) f.ref = `${f.severity}.${++n[f.severity]}`;
  return sorted;
}

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function listText(items, max = 4) {
  const xs = [...items];
  if (xs.length <= 1) return xs.join('');
  if (xs.length > max) return `${xs.slice(0, max - 1).join(', ')} and ${xs.length - (max - 1)} more`;
  return `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;
}

export function pathOnly(url) {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
}

// "on /contact/", "on 3 pages (/a/, /b/ and /c/)", "on every page".
export function wherePages(urls, totalPages) {
  const paths = [...new Set(urls)].map(pathOnly);
  if (totalPages > 2 && paths.length >= totalPages) return 'on every page';
  if (paths.length === 1) return `on ${paths[0]}`;
  return `on ${paths.length} pages (${listText(paths, 3)})`;
}

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen', 'Twenty'];
// "Fifteen" at the start of a title, "fifteen" mid-sentence, digits past twenty.
export const countWord = (n, { lower = false } = {}) => {
  const w = WORDS[n];
  if (!w) return String(n);
  return lower ? w.toLowerCase() : w;
};

export const upperFirst = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

// "One old URL", "Fifteen old URLs", "23 old URLs": counts at the start of a title, as the launch plan writes them.
export const countTitle = (n, one, many = `${one}s`) => `${countWord(n)} ${n === 1 ? one : many}`;

// "a, b or c"
export function listOr(items) {
  const xs = [...items];
  return xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs.at(-1)}`;
}

// Page paths as people say them.
export const pageName = (path) => (path === '/' ? 'the homepage' : path);
