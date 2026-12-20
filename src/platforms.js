// Platform, host and DNS fingerprints.
// IPs and CNAME targets are the ones each platform documents for custom domains.
// Extend the tables here; nothing else hard-codes platforms.

export function detectPlatform(facts, headers = {}) {
  if (!facts) return null;
  const gen = String(facts.generator || '').toLowerCase();
  const assets = facts.assets.join(' ');
  if (facts.wfSite || gen.includes('webflow')) return 'Webflow';
  if (gen.includes('framer') || /framerusercontent\.com/.test(assets)) return 'Framer';
  if (gen.includes('squarespace') || /squarespace(-cdn)?\.com/.test(assets)) return 'Squarespace';
  if (gen.includes('wix') || /wixstatic\.com|parastorage\.com/.test(assets)) return 'Wix';
  if (gen.includes('wordpress') || /\/wp-(content|includes)\//.test(assets)) return 'WordPress';
  if (/cdn\.shopify\.com/.test(assets)) return 'Shopify';
  if (gen.startsWith('astro') || /\/_astro\//.test(assets)) return 'Astro';
  if (/\/_next\/static\//.test(assets) || /next\.js/i.test(headers['x-powered-by'] || '')) return 'Next.js';
  if (/\/_nuxt\//.test(assets)) return 'Nuxt';
  if (/\/_app\/immutable\//.test(assets)) return 'SvelteKit';
  if (gen.startsWith('hugo')) return 'Hugo';
  if (gen.startsWith('eleventy')) return 'Eleventy';
  if (gen.includes('gatsby')) return 'Gatsby';
  return null;
}

export function detectHosting(headers = {}, host = '') {
  if (/\.pages\.dev$/i.test(host)) return 'Cloudflare Pages';
  if (/\.netlify\.app$/i.test(host)) return 'Netlify';
  if (/\.vercel\.app$/i.test(host)) return 'Vercel';
  if (/\.webflow\.io$/i.test(host)) return 'Webflow';
  if (/\.github\.io$/i.test(host)) return 'GitHub Pages';
  if (headers['x-vercel-id']) return 'Vercel';
  if (headers['x-nf-request-id'] || /netlify/i.test(headers.server || '')) return 'Netlify';
  if (headers['x-github-request-id']) return 'GitHub Pages';
  if (headers['cf-ray'] || /cloudflare/i.test(headers.server || '')) return 'Cloudflare';
  return null;
}

// Asset CDNs that belong to a site builder. Assets here break when that site is deleted.
export const PLATFORM_ASSET_HOSTS = {
  Webflow: [/(^|\.)website-files\.com$/i, /^uploads-ssl\.webflow\.com$/i, /(^|\.)webflow\.io$/i],
  Framer: [/(^|\.)framerusercontent\.com$/i],
  Squarespace: [/(^|\.)squarespace-cdn\.com$/i, /^static1\.squarespace\.com$/i],
  Wix: [/(^|\.)wixstatic\.com$/i, /(^|\.)parastorage\.com$/i],
  Shopify: [/^cdn\.shopify\.com$/i],
};

export function platformOfAssetHost(host) {
  for (const [platform, patterns] of Object.entries(PLATFORM_ASSET_HOSTS)) {
    if (patterns.some((p) => p.test(host))) return platform;
  }
  return null;
}

// Webflow CDN paths start with the 24-hex site ID: cdn.prod.website-files.com/<siteId>/...
export function webflowSiteIdOf(url) {
  try {
    const u = new URL(url);
    if (!/website-files\.com$/i.test(u.host)) return null;
    const first = u.pathname.split('/')[1] || '';
    return /^[0-9a-f]{24}$/i.test(first) ? first.toLowerCase() : null;
  } catch {
    return null;
  }
}

export const PLATFORM_DNS = {
  Webflow: { a: ['198.202.211.1', '75.2.70.75', '99.83.190.102'], cname: [/(^|\.)webflow\.(com|io)\.?$/i] },
  Squarespace: { a: ['198.185.159.144', '198.185.159.145', '198.49.23.144', '198.49.23.145'], cname: [/(^|\.)squarespace\.com\.?$/i] },
  Wix: { a: [], cname: [/(^|\.)wixdns\.net\.?$/i] },
  Framer: { a: [], cname: [/(^|\.)framer\.(app|website)\.?$/i] },
  Netlify: { a: ['75.2.60.5'], cname: [/(^|\.)netlify\.(app|com)\.?$/i] },
  Vercel: { a: ['76.76.21.21'], cname: [/(^|\.)vercel-dns\.com\.?$/i, /(^|\.)vercel\.app\.?$/i] },
  'GitHub Pages': { a: ['185.199.108.153', '185.199.109.153', '185.199.110.153', '185.199.111.153'], cname: [/(^|\.)github\.io\.?$/i] },
  'Cloudflare Pages': { a: [], cname: [/(^|\.)pages\.dev\.?$/i] },
};

export function platformOfIps(ips = []) {
  for (const [platform, fp] of Object.entries(PLATFORM_DNS)) {
    const hit = ips.find((ip) => fp.a.includes(ip));
    if (hit) return { platform, value: hit };
  }
  return null;
}

export function platformOfCname(targets = []) {
  for (const [platform, fp] of Object.entries(PLATFORM_DNS)) {
    const hit = targets.find((t) => fp.cname.some((re) => re.test(t)));
    if (hit) return { platform, value: hit };
  }
  return null;
}

const NS_PROVIDERS = [
  ['Cloudflare', /\.ns\.cloudflare\.com\.?$/i],
  ['SiteGround', /siteground\.(net|com)\.?$/i],
  ['GoDaddy', /domaincontrol\.com\.?$/i],
  ['AWS Route 53', /awsdns/i],
  ['Google Cloud DNS', /googledomains\.com\.?$|google\.com\.?$/i],
  ['Netlify DNS', /nsone\.net\.?$/i],
  ['Vercel DNS', /vercel-dns\.com\.?$/i],
  ['Squarespace', /squarespacedns\.com\.?$/i],
  ['Wix', /wixdns\.net\.?$/i],
  ['Crazy Domains', /crazydomains\.com\.?$/i],
  ['VentraIP', /nameserver\.net\.au\.?$|ventraip/i],
  ['Namecheap', /registrar-servers\.com\.?$/i],
  ['DigitalOcean', /digitalocean\.com\.?$/i],
];

export function nsProvider(ns = []) {
  for (const [name, re] of NS_PROVIDERS) if (ns.some((n) => re.test(n))) return name;
  return ns.length ? ns[0].replace(/\.$/, '') : null;
}
