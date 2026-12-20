// The studio's QA checklist mapped to the checks that cover it, what still needs a person, and the launch-day steps.
// Items come from the "Webflow QA Checklist" the studio already uses; edit here to match another checklist.

// part: which part of the run covers the item. crawl always runs; render, lighthouse, dns and live may be skipped.
export const CHECKLIST = [
  // Site-wide
  { area: 'Site-wide', item: 'Favicon', ids: ['favicon-missing', 'favicon-broken'], part: 'crawl' },
  { area: 'Site-wide', item: 'Sitemap', ids: ['sitemap-missing', 'sitemap-bad-urls', 'sitemap-preview-host', 'sitemap-foreign-host', 'sitemap-incomplete', 'sitemap-not-in-robots'], part: 'crawl' },
  { area: 'Site-wide', item: 'robots.txt', ids: ['robots-missing', 'robots-blocks-all'], part: 'crawl' },
  { area: 'Site-wide', item: 'Styled 404 page', ids: ['soft-404', 'not-found-unstyled', 'not-found-redirect'], part: 'crawl' },
  { area: 'Site-wide', item: 'Default share (OG) image', ids: ['og-missing'], part: 'crawl' },
  { area: 'Site-wide', item: 'Noindex off at launch, staging kept out of Google', ids: ['noindex-in-html', 'noindex-some-pages', 'noindex-header', 'preview-indexable'], part: 'crawl' },
  { area: 'Site-wide', item: 'www and non-www: one 301s to the other', ids: [], part: 'manual', note: 'After the switch (launch-day checklist)' },
  { area: 'Site-wide', item: 'Analytics and Pixel firing', ids: ['tracking-missing', 'tracking-unverified', 'tracking-double', 'tracking-partial', 'tracking-none'], part: 'crawl', partial: 'Finds the tags; firing is checked in GA4 Realtime' },
  { area: 'Site-wide', item: 'Cookie banner, and consent actually blocks scripts', ids: ['consent-missing'], part: 'crawl', partial: 'Finds the banner; blocking needs a person' },
  { area: 'Site-wide', item: '301s for changed slugs', ids: ['old-urls-404', 'old-redirects-lost', 'redirects-temporary', 'redirect-chains', 'redirects-to-home', 'old-urls-error'], part: 'live' },
  { area: 'Site-wide', item: 'URL form matches the live site', ids: ['url-style-change', 'url-style-mixed', 'url-duplicates', 'url-other-form-404'], part: 'crawl' },
  { area: 'Site-wide', item: 'SSL certificate', ids: [], part: 'manual', note: 'After the switch (launch-day checklist)' },
  { area: 'Site-wide', item: 'No mixed content', ids: ['mixed-content'], part: 'crawl' },
  { area: 'Site-wide', item: 'Privacy and terms links', ids: ['privacy-missing'], part: 'crawl' },
  { area: 'Site-wide', item: 'No files left on the old platform', ids: ['foreign-assets'], part: 'crawl' },
  { area: 'Site-wide', item: 'Minified CSS and JavaScript', ids: ['lh-unminified-css', 'lh-unminified-javascript'], part: 'lighthouse' },
  { area: 'Site-wide', item: 'Fonts load well', ids: ['lh-font-display-insight'], part: 'lighthouse' },
  { area: 'Site-wide', item: 'Lighthouse mobile at or above budget', ids: ['lh-mobile-speed'], part: 'lighthouse' },
  { area: 'Site-wide', item: 'Static files cached', ids: ['cache-short'], part: 'crawl' },
  { area: 'Site-wide', item: 'Cross-browser and real-phone testing', ids: [], part: 'manual' },
  { area: 'Site-wide', item: 'DNS and MX records after changes', ids: ['dns-apex-old-platform', 'email-auth', 'dns-caa'], part: 'dns' },
  { area: 'Site-wide', item: 'Backup before launch', ids: [], part: 'manual' },
  // Forms
  { area: 'Forms', item: 'Form can send (real key or endpoint)', ids: ['form-cant-send', 'form-missing'], part: 'crawl' },
  { area: 'Forms', item: 'Spam protection', ids: ['form-no-spam'], part: 'crawl' },
  { area: 'Forms', item: 'Labels on every field', ids: ['form-labels'], part: 'crawl' },
  { area: 'Forms', item: 'Tested end to end, right recipients, submission limits', ids: ['form-no-action'], part: 'manual' },
  // Per page
  { area: 'Per page', item: 'Links work', ids: ['links-broken', 'links-redirect', 'links-external-broken'], part: 'crawl' },
  { area: 'Per page', item: 'No lorem ipsum or placeholder text', ids: ['placeholder-text'], part: 'crawl' },
  { area: 'Per page', item: 'Dates and copyright current', ids: ['copyright-stale'], part: 'crawl' },
  { area: 'Per page', item: 'No sideways scrolling at any width', ids: ['mobile-overflow'], part: 'render', partial: 'Rendered pages only, at 320 and 390 px' },
  { area: 'Per page', item: 'One H1, headings in order', ids: ['h1-missing', 'h1-multiple', 'heading-order'], part: 'crawl' },
  { area: 'Per page', item: 'Alt text', ids: ['alt-missing'], part: 'crawl' },
  { area: 'Per page', item: 'Keyboard focus visible', ids: [], part: 'manual' },
  { area: 'Per page', item: 'Colour contrast', ids: ['lh-accessibility'], part: 'lighthouse', partial: 'Homepage only' },
  { area: 'Per page', item: 'Unique titles', ids: ['title-missing', 'title-duplicate', 'title-long'], part: 'crawl' },
  { area: 'Per page', item: 'Meta descriptions', ids: ['description-missing', 'description-duplicate', 'description-long'], part: 'crawl' },
  { area: 'Per page', item: 'Canonical', ids: ['canonical-missing', 'canonical-redirects', 'canonical-preview-host', 'canonical-foreign', 'canonical-other-page'], part: 'crawl' },
  { area: 'Per page', item: 'Structured data (JSON-LD)', ids: ['schema-missing'], part: 'crawl', partial: 'Homepage only' },
  { area: 'Per page', item: 'Descriptive image file names', ids: ['image-names'], part: 'crawl' },
  { area: 'Per page', item: 'No "#" placeholder links; mailto links', ids: ['links-placeholder', 'email-unlinked'], part: 'crawl' },
  { area: 'Per page', item: 'Interactions and embeds work', ids: ['webflow-ix-hidden', 'widget-blank', 'widget-blank-page', 'console-errors', 'page-errors', 'failed-requests'], part: 'render', partial: 'Finds hidden content, blank embeds and errors; the feel needs a person' },
  { area: 'Per page', item: 'Images compressed, lazy loading', ids: ['images-heavy', 'lh-image-delivery-insight'], part: 'crawl' },
  { area: 'Per page', item: 'No layout shift', ids: ['lh-cls-culprits-insight'], part: 'lighthouse', partial: 'Homepage only' },
  { area: 'Per page', item: 'CMS slugs and pagination', ids: ['old-urls-404'], part: 'live', partial: 'Old slugs only' },
];

export const NEEDS_A_PERSON = [
  'Send a real test enquiry from every form and confirm it reaches the right inbox; check spam settings and submission limits.',
  'In GTM Preview mode (or GA4 DebugView), confirm each tag fires once per page view, then check GA4 Realtime and Meta Events Manager after launch.',
  'If there is a cookie banner, confirm analytics and ads wait for consent.',
  'Read every page for copy that is wrong or contradicts the offer; this tool only catches placeholder text.',
  'Test on a real iPhone and Android phone, and in Safari, Firefox and Chrome: menus, forms, animations and embeds.',
  'Tab through the header, menu and forms with the keyboard; focus must always be visible.',
  'Back up the old site before the switch (site export and CMS CSVs).',
];

// Coverage rows: [area, item, how, result]. data is the checks' data, for results that need more than "Passed".
export function coverage(findings, ran, data = {}) {
  const byId = new Map();
  for (const f of findings) {
    if (!byId.has(f.id)) byId.set(f.id, []);
    byId.get(f.id).push(f.ref);
  }
  return CHECKLIST.map((c) => {
    const how = c.part === 'manual' ? 'Needs a person' : c.partial ? `Partly automatic: ${c.partial}` : 'Automatic';
    let result;
    if (c.part === 'manual') result = c.note || 'Needs a person';
    else if (c.part !== 'crawl' && !ran[c.part]) result = 'Not run';
    else {
      const refs = c.ids.flatMap((id) => byId.get(id) || []);
      refs.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
      result = refs.length ? refs.join(', ') : passedText(c, data);
    }
    return { area: c.area, item: c.item, how, result };
  });
}

// What "no finding" means for items where it isn't simply a pass.
function passedText(c, data) {
  if (c.ids.includes('consent-missing')) {
    const found = data.tracking?.previewConsent || [];
    return found.length ? `Found ${found.join(', ')}` : 'No banner on either site';
  }
  if (c.ids.includes('tracking-missing') && data.tracking && !data.tracking.preview?.length && !data.tracking.live?.length) return 'No tags on either site';
  if (c.ids.includes('form-cant-send') && data.forms && !data.forms.forms?.length) return 'No forms found';
  return 'Passed';
}

// Ordered launch-day steps, tailored to the DNS situation and hosts.
export function launchDay({ stack, dnsData, livePlatform, productionHost, previewHost, hasForms, hasTracking, hasOldUrls }) {
  const host = productionHost || null;
  const twin = host ? (/^www\./.test(host) ? host.slice(4) : `www.${host}`) : null;
  const domains = host ? `${host} and ${twin}` : 'the domain and its www twin';
  const redirect = host ? `a 301 from ${twin} to ${host}` : 'a 301 from one to the other';
  const before = [];
  const sw = [];
  const after = [];
  before.push('Every P0 item is fixed, merged and checked on the preview. Re-run launch-check against the preview and confirm no P0 items remain.');
  if (livePlatform) before.push(`Back up the ${livePlatform} site, and keep its plan for 30 days as a rollback. Don't delete it or its assets until nothing loads from its CDN.`);
  const nsMove = dnsData && stack.cf && dnsData.provider !== 'Cloudflare';
  if (nsMove) {
    before.push(`Add the domain to Cloudflare (free plan). Before changing nameservers, check every record below exists in Cloudflare's DNS tab, especially MX${dnsData.mail ? ` (${dnsData.mail})` : ''}, SPF, DKIM, DMARC and verification TXT records. Set the website records to DNS only until the switch.`);
    before.push('Lower the TTL on the current A and CNAME records to 300 seconds a day ahead, if the DNS host allows it.');
    sw.push(`At the domain registrar, change the nameservers from ${dnsData.provider || 'the current DNS host'} to the two Cloudflare gives you.`);
    sw.push(`In the Pages project, add ${domains} as custom domains, then add ${redirect} (a Cloudflare redirect rule).`);
  } else if (stack.cf) {
    sw.push(`In the Pages project, add ${domains} as custom domains, then add ${redirect}.`);
  } else {
    sw.push(`Point the domain's A and CNAME records at ${stack.hostName}, leaving MX and TXT records untouched.`);
  }
  sw.push(`Wait for the certificate, then load ${host ? `https://${twin}` : 'the other host'}: it should 301 to ${host ? `https://${host}` : 'the main one'} in a single hop.`);
  if (!hasOldUrls) before.push("Save the live site's sitemap URLs to old-urls.txt before the switch; after it, the old site can't be crawled.");
  after.push(
    `Run launch-check ${host ? `https://${host}` : '<production url>'} --urls old-urls.txt to confirm redirects, canonicals and tracking on the real domain.${hasOldUrls ? " old-urls.txt is in this report's folder: every URL the live site served on the day of this run." : ''}`,
  );
  if (hasTracking) after.push('Check GA4 Realtime shows visits and the Meta Pixel fires (Events Manager test events).');
  if (hasForms) after.push('Send a test enquiry, and keep an eye on form submissions for the first 48 hours.');
  after.push('Submit the sitemap in Google Search Console and inspect the homepage and two key pages; watch the Pages and Not found reports for two weeks.');
  if (previewHost) after.push(`Confirm ${previewHost} still sends X-Robots-Tag: noindex and the real domain doesn't.`);
  if (livePlatform) after.push(`After 30 days with no rollback, cancel the ${livePlatform} plan.`);
  return { before, switch: sw, after };
}
