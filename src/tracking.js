// Analytics and ad tag IDs found in a page's scripts.
// IDs are only taken from script code, script URLs and tracking noscript tags, never from visible text.

const PATTERNS = [
  // [type, regex over script code + script URLs, capture group]
  ['gtm', /['"=](GTM-[A-Z0-9]{4,10})\b/g],
  ['ga4', /['"=](G-[A-Z0-9]{6,12})\b/g],
  ['ua', /['"=](UA-\d{4,10}-\d{1,4})\b/g],
  ['google-ads', /['"=](AW-\d{6,12})\b/g],
  ['meta-pixel', /fbq\(\s*['"]init['"]\s*,\s*['"]?(\d{8,20})/g],
  ['linkedin', /_linkedin_partner_id\s*=\s*["']?(\d{3,12})/g],
  ['hotjar', /hjid\s*:\s*(\d{4,10})/g],
  ['clarity', /["']clarity["']\s*,\s*["']script["']\s*,\s*["']([a-z0-9]{6,12})["']/gi],
  ['tiktok', /ttq\.load\(\s*['"]([A-Z0-9]{10,30})['"]/g],
];

const NOSCRIPT = [
  ['gtm', /googletagmanager\.com\/ns\.html\?id=(GTM-[A-Z0-9]{4,10})/g],
  ['meta-pixel', /facebook\.com\/tr\?id=(\d{8,20})/g],
];

export const TRACKING_LABELS = {
  gtm: 'Google Tag Manager',
  ga4: 'GA4',
  ua: 'Universal Analytics',
  'google-ads': 'Google Ads',
  'meta-pixel': 'Meta Pixel',
  linkedin: 'LinkedIn Insight',
  hotjar: 'Hotjar',
  clarity: 'Microsoft Clarity',
  tiktok: 'TikTok Pixel',
  plausible: 'Plausible',
  fathom: 'Fathom',
};

export function trackingLabel(t) {
  const name = TRACKING_LABELS[t.type] || t.type;
  return t.id && t.id !== t.type ? `${name} ${t.id}` : name;
}

export function extractTracking({ inlineJs = '', scriptSrcs = [], html = '' }) {
  const found = new Map();
  const add = (type, id, via) => {
    const key = `${type}:${id}`;
    if (!found.has(key)) found.set(key, { type, id, via });
  };
  const code = `${inlineJs}\n${scriptSrcs.map((s) => `"${s}"`).join('\n')}`;
  for (const [type, re] of PATTERNS) for (const m of code.matchAll(re)) add(type, m[1], 'script');
  for (const [type, re] of NOSCRIPT) for (const m of html.matchAll(re)) add(type, m[1], 'noscript');
  if (/plausible\.io\/js\//.test(code)) add('plausible', 'plausible', 'script');
  if (/cdn\.usefathom\.com/.test(code)) add('fathom', 'fathom', 'script');
  return [...found.values()];
}
