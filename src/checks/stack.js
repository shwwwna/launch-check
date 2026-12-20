// File names and wording that depend on the new site's framework and host, so prompts point at real files.
export function stackOf(ctx) {
  const { platform, hosting } = ctx.preview;
  const cf = /cloudflare/i.test(hosting || '');
  const netlify = hosting === 'Netlify';
  const vercel = hosting === 'Vercel';
  return {
    platform,
    hosting,
    astro: platform === 'Astro',
    cf,
    netlify,
    vercel,
    hostName: cf ? 'Cloudflare Pages' : hosting || 'the host',
    redirectsFile: cf || netlify ? 'public/_redirects' : vercel ? 'vercel.json ("redirects")' : "the host's redirect rules",
    headersFile: cf || netlify ? 'public/_headers' : vercel ? 'vercel.json ("headers")' : "the host's header rules",
    configFile: platform === 'Astro' ? 'astro.config.mjs' : platform === 'Next.js' ? 'next.config.js' : 'the site config',
  };
}
