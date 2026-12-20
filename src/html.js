// Everything the checks need from one HTML page, extracted once.
import * as cheerio from 'cheerio';
import { extractTracking } from './tracking.js';
import { normalize } from './util/url.js';

// Embeds that render into an empty container when their script works.
export const WIDGETS = [
  ['Elfsight', '[class*="elfsight-app-"]'],
  ['Calendly', '.calendly-inline-widget'],
  ['Instagram embed', 'blockquote.instagram-media'],
  ['X (Twitter) embed', 'blockquote.twitter-tweet'],
  ['Typeform', '[data-tf-widget], [data-tf-live]'],
  ['HubSpot form', '.hbspt-form, .hs-form-frame'],
  ['Juicer', '.juicer-feed'],
  ['Trustindex', '.ti-widget'],
];

const CONSENT = [
  ['Cookiebot', /cookiebot/i],
  ['OneTrust', /cookielaw\.org|onetrust/i],
  ['CookieYes', /cookieyes/i],
  ['Osano', /osano\.com/i],
  ['Termly', /termly\.io/i],
  ['Finsweet Cookie Consent', /fs-cc|cookie-consent@/i],
  ['Iubenda', /iubenda/i],
  ['Complianz', /complianz/i],
];

const PLACEHOLDER_TEXT = /lorem ipsum|\[\s*placeholder[^\]]*\]|\[todo\]|\btodo:|\{\{\s*[\w.]+\s*\}\}|\[object Object\]|\bundefined undefined\b/gi;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.([A-Z]{2,24})\b/gi;
const NOT_TLD = /^(png|jpe?g|gif|webp|svg|avif|css|js)$/i;

function parseSrcset(value, abs) {
  if (!value) return [];
  return value
    .split(/,\s+/)
    .map((part) => abs(part.trim().split(/\s+/)[0]))
    .filter(Boolean);
}

export function cssUrls(css) {
  const out = [];
  for (const m of String(css || '').matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)) {
    if (!/^data:/i.test(m[2])) out.push(m[2]);
  }
  return out;
}

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

export function extractFacts(html, pageUrl) {
  const $ = cheerio.load(html);
  const abs = (v) => (v == null || String(v).trim() === '' ? null : normalize(String(v).trim(), pageUrl));
  const metaName = (n) => $('meta').filter((_, el) => (el.attribs.name || '').toLowerCase() === n).first().attr('content') ?? null;
  const metaProp = (p) => $('meta').filter((_, el) => (el.attribs.property || '').toLowerCase() === p).first().attr('content') ?? null;
  const relHas = (el, word) => (el.attribs.rel || '').toLowerCase().split(/\s+/).includes(word);

  const title = clean($('title').first().text()) || null;
  const canonicalEl = $('link').filter((_, el) => relHas(el, 'canonical')).first();
  const canonicalRaw = canonicalEl.attr('href') ?? null;
  const robotsMeta = [metaName('robots'), metaName('googlebot')].filter(Boolean).join(', ').toLowerCase() || null;
  const iconEl = $('link').filter((_, el) => relHas(el, 'icon')).first();

  const headingSeq = [];
  const h1s = [];
  $('h1, h2, h3, h4, h5, h6').each((_, el) => {
    const level = Number(el.tagName[1]);
    headingSeq.push(level);
    if (level === 1) h1s.push(clean($(el).text()).slice(0, 160));
  });

  const links = [];
  $('a').each((_, el) => {
    const raw = el.attribs.href;
    if (raw == null) return;
    const trimmed = raw.trim();
    const special = /^(mailto|tel|javascript|sms|data):/i.test(trimmed);
    links.push({
      raw: trimmed,
      href: special || trimmed === '' || trimmed === '#' ? null : abs(trimmed),
      scheme: special ? trimmed.split(':')[0].toLowerCase() : null,
      text: clean($(el).text()).slice(0, 80),
      chrome: $(el).closest('nav, header, footer').length > 0,
      // JS-driven controls (menus, tabs, lightboxes) legitimately use href="#".
      toggle:
        el.attribs.role === 'button' ||
        el.attribs['aria-expanded'] != null ||
        el.attribs['aria-controls'] != null ||
        el.attribs['aria-haspopup'] != null ||
        /\b(w-lightbox|w-tab-link|w-nav|w-dropdown|dropdown|toggle|menu-button|hamburger|burger|modal|popup|lightbox|tab)\b/i.test(el.attribs.class || '') ||
        'data-toggle' in el.attribs ||
        'data-bs-toggle' in el.attribs,
    });
  });

  const images = [];
  $('img').each((_, el) => {
    const a = el.attribs;
    images.push({
      src: abs(a.src || a['data-src']),
      srcset: parseSrcset(a.srcset, abs),
      alt: a.alt ?? null,
      width: a.width || null,
      height: a.height || null,
      loading: a.loading || null,
    });
  });

  const assets = new Set();
  const addAsset = (v) => {
    const u = abs(v);
    if (u) assets.add(u);
  };
  for (const img of images) {
    if (img.src) assets.add(img.src);
    img.srcset.forEach((s) => assets.add(s));
  }
  $('source').each((_, el) => {
    parseSrcset(el.attribs.srcset, abs).forEach((s) => assets.add(s));
    addAsset(el.attribs.src);
  });
  $('video, audio, track').each((_, el) => {
    addAsset(el.attribs.src);
    addAsset(el.attribs.poster);
  });
  $('link').each((_, el) => {
    const rel = (el.attribs.rel || '').toLowerCase();
    if (/stylesheet|icon|preload|modulepreload|apple-touch-icon|manifest/.test(rel)) addAsset(el.attribs.href);
  });
  $('[style]').each((_, el) => cssUrls(el.attribs.style).forEach(addAsset));
  $('style').each((_, el) => cssUrls($(el).html()).forEach(addAsset));

  const scripts = [];
  let inlineJs = '';
  $('script').each((_, el) => {
    const a = el.attribs;
    const type = (a.type || '').toLowerCase();
    if (a.src) {
      const src = abs(a.src);
      scripts.push({ src, type, async: 'async' in a, defer: 'defer' in a });
      if (src) assets.add(src);
    } else if (!type || /javascript|module/.test(type)) {
      inlineJs += `\n${$(el).html() || ''}`;
    }
  });
  const jsonLd = $('script').filter((_, el) => (el.attribs.type || '').toLowerCase() === 'application/ld+json').length;
  const iframes = $('iframe')
    .map((_, el) => abs(el.attribs.src))
    .get()
    .filter(Boolean);

  const forms = [];
  $('form').each((_, el) => {
    const $f = $(el);
    const a = el.attribs;
    const inputs = [];
    $f.find('input, textarea, select').each((_, i) => {
      const ia = i.attribs;
      const type = (ia.type || (i.tagName === 'input' ? 'text' : i.tagName)).toLowerCase();
      const needsLabel = !['hidden', 'submit', 'button', 'reset', 'image'].includes(type);
      const labelled =
        !needsLabel ||
        Boolean(ia['aria-label'] || ia['aria-labelledby'] || ia.title) ||
        (ia.id && $(`label[for="${ia.id.replace(/"/g, '\\"')}"]`).length > 0) ||
        $(i).closest('label').length > 0;
      inputs.push({ tag: i.tagName, type, name: ia.name || null, value: ia.value ?? null, id: ia.id || null, labelled });
    });
    const scope = `${$.html(el)}`;
    forms.push({
      action: a.action != null && a.action.trim() !== '' ? abs(a.action) : null,
      rawAction: a.action ?? null,
      method: (a.method || 'get').toLowerCase(),
      id: a.id || null,
      name: a.name || a['data-name'] || null,
      attrs: Object.keys(a),
      inputs,
      captcha: /g-recaptcha|h-captcha|cf-turnstile|data-sitekey|recaptcha\/api|turnstile/i.test(scope),
      honeypot: inputs.some((i) => /botcheck|_gotcha|honeypot|^hp[_-]|bot[_-]?field/i.test(i.name || '') && ['hidden', 'checkbox', 'text'].includes(i.type)),
      webflow: $f.closest('.w-form').length > 0 || 'data-wf-page-id' in a || 'data-wf-element-id' in a,
      netlify: 'data-netlify' in a || 'netlify' in a,
      lead: inputs.some((i) => i.type === 'email' || i.tag === 'textarea' || i.type === 'tel'),
    });
  });

  const widgets = [];
  for (const [name, selector] of WIDGETS) {
    const n = $(selector).length;
    if (n) widgets.push({ name, selector, count: n });
  }

  const pageText = (() => {
    const body = $('body').clone();
    body.find('script, style, noscript, template, svg, iframe').remove();
    body.find('p, div, li, dt, dd, h1, h2, h3, h4, h5, h6, section, article, header, footer, nav, aside, td, th, br, blockquote, figcaption').after(' ');
    return clean(body.text());
  })();
  const placeholders = [];
  for (const m of pageText.matchAll(PLACEHOLDER_TEXT)) {
    if (placeholders.length >= 5) break;
    const start = Math.max(0, m.index - 30);
    placeholders.push({ match: m[0], context: pageText.slice(start, m.index + m[0].length + 30) });
  }
  const mailtos = links.filter((l) => l.scheme === 'mailto').map((l) => l.raw.slice(7).split('?')[0].toLowerCase());
  const emails = [...new Set([...pageText.matchAll(EMAIL)].filter((m) => !NOT_TLD.test(m[1])).map((m) => m[0].toLowerCase()))];
  const unlinkedEmails = emails.filter((e) => !mailtos.includes(e));
  const copyright = pageText.match(/(?:©|\(c\)|copyright)\s*(?:\d{4}\s*[-–]\s*)?(\d{4})/i);
  const consentText = `${inlineJs} ${scripts.map((s) => s.src).join(' ')}`;

  const wfAnimated = $('[data-w-id]');
  return {
    title,
    metaDescription: metaName('description'),
    canonical: abs(canonicalRaw),
    canonicalRaw,
    robotsMeta,
    lang: $('html').attr('lang') || null,
    generator: metaName('generator'),
    viewport: metaName('viewport'),
    h1s,
    headingSeq,
    og: { image: abs(metaProp('og:image')), title: metaProp('og:title'), description: metaProp('og:description') },
    twitterImage: abs(metaName('twitter:image')),
    favicon: abs(iconEl.attr('href')),
    wfSite: ($('html').attr('data-wf-site') || '').toLowerCase() || null,
    wfInteractions: wfAnimated.length,
    wfHidden: wfAnimated.filter((_, el) => /opacity\s*:\s*0(?![.\d])|visibility\s*:\s*hidden/i.test(el.attribs.style || '')).length,
    hasWebflowJs: scripts.some((s) => /webflow[\w.-]*\.js/i.test(s.src || '')),
    links,
    images,
    assets: [...assets],
    scripts,
    iframes,
    forms,
    jsonLd,
    widgets,
    consent: CONSENT.filter(([, re]) => re.test(consentText)).map(([name]) => name),
    tracking: extractTracking({ inlineJs, scriptSrcs: scripts.map((s) => s.src).filter(Boolean), html }),
    textLength: pageText.length,
    placeholders,
    unlinkedEmails,
    copyrightYear: copyright ? Number(copyright[1]) : null,
  };
}
