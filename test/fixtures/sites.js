// Two practice sites modelled on a real Webflow-to-Astro migration.
// The live site is Webflow-like. The preview is an Astro rebuild on Cloudflare Pages with the same
// launch blockers the real one had. Every planted problem is listed in PLANTED and asserted in the tests.

export const PLANTED = {
  P0: ['form-cant-send', 'tracking-missing', 'old-urls-404', 'url-style-change', 'canonical-preview-host', 'foreign-assets', 'preview-indexable', 'widget-blank', 'dns-apex-old-platform'],
  P1: ['redirects-temporary', 'redirect-chains', 'links-broken', 'sitemap-bad-urls', 'cache-short', 'placeholder-text', 'mobile-overflow', 'webflow-ix-hidden'],
  P2: ['title-duplicate', 'description-missing', 'alt-missing', 'email-auth', 'links-placeholder', 'image-names'],
};

const LIVE_ID = '64a1b2c3d4e5f60718293a4b';
const OTHER_ID = '6a7b8c9d0e1f2a3b4c5d6e7f';
const WF = `https://cdn.prod.website-files.com/${LIVE_ID}`;
const WF_OTHER = `https://cdn.prod.website-files.com/${OTHER_ID}`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const html = (body) => ({ type: 'html', body });

// ---------- Live site (Webflow) ----------

const TRACKING_HEAD = `<script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','GTM-TEST123');</script>
<script async src="https://www.googletagmanager.com/gtag/js?id=G-TESTGA4X1"></script>
<script type="text/javascript">window.dataLayer = window.dataLayer || [];function gtag(){dataLayer.push(arguments);}gtag('set', 'developer_id.dZGVlNj', true);gtag('js', new Date());gtag('config', 'G-TESTGA4X1');</script>
<script type="text/javascript">!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window, document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('consent', 'revoke');fbq('init', '1234567890123456');fbq('track', 'PageView');</script>`;

function livePage({ path, title, description, h1, body = '' }) {
  return html(`<!DOCTYPE html>
<html data-wf-domain="www.example-studio.test" data-wf-page="64a1b2c3d4e5f60718293a5${path.length % 10}" data-wf-site="${LIVE_ID}" lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
<meta content="${description}" name="description">
<meta content="width=device-width, initial-scale=1" name="viewport">
<meta content="Webflow" name="generator">
<link href="%%LIVE_ORIGIN%%${path}" rel="canonical">
<link href="${WF}/css/example-studio.webflow.shared.4f2a9c1e.min.css" rel="stylesheet" type="text/css">
<link href="${WF}/64a1b2c3d4e5f60718293a99_favicon.png" rel="shortcut icon" type="image/x-icon">
${TRACKING_HEAD}
</head>
<body>
<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-TEST123" height="0" width="0" style="display:none;visibility:hidden"></iframe></noscript>
<header class="navbar w-nav"><nav class="nav-menu w-nav-menu">
<a href="/" class="brand w-nav-brand">Example Studio</a>
<a href="/work" class="nav-link w-nav-link">Work</a>
<a href="/services/websites" class="nav-link w-nav-link">Services</a>
<a href="/about" class="nav-link w-nav-link">About</a>
<a href="/blog" class="nav-link w-nav-link">Blog</a>
<a href="/contact" class="nav-link w-nav-link">Contact</a>
</nav></header>
<main>
<h1>${h1}</h1>
${body}
</main>
<footer class="footer"><a href="/privacy">Privacy</a><p>© 2026 Example Studio</p></footer>
<script src="${WF}/js/webflow.8a1b2c3d.js" type="text/javascript"></script>
</body>
</html>`);
}

const liveDefs = [
  { path: '/', title: 'Example Studio | Websites for clinics and small businesses', description: 'Example Studio designs fast websites for clinics, practices and small businesses on the South Coast.', h1: 'Websites that bring in patients', body: '<div data-w-id="1a2b3c4d-0000-4000-8000-000000000001" style="opacity:0" class="hero-intro"><p>We design and build websites for clinics.</p></div><a href="/work/harbour-clinic">Harbour Clinic</a> <a href="/medical">Medical websites</a> <a href="/blog">Read the blog</a>' },
  { path: '/work', title: 'Work | Example Studio', description: 'Selected website projects for clinics and local businesses.', h1: 'Our work', body: '<a href="/work/harbour-clinic">Harbour Clinic</a> <a href="/work/coastal-dental">Coastal Dental</a>' },
  { path: '/work/harbour-clinic', title: 'Harbour Clinic | Example Studio', description: 'Harbour Clinic: a faster booking site for a busy GP clinic.', h1: 'Harbour Clinic' },
  { path: '/work/coastal-dental', title: 'Coastal Dental | Example Studio', description: 'Coastal Dental: a new website with online booking.', h1: 'Coastal Dental' },
  { path: '/services/healthcare', title: 'Healthcare websites | Example Studio', description: 'Websites for GP clinics, dentists and allied health.', h1: 'Healthcare websites' },
  { path: '/services/websites', title: 'Website design | Example Studio', description: 'Website design and development in Webflow.', h1: 'Website design' },
  {
    path: '/contact',
    title: 'Contact | Example Studio',
    description: 'Tell us about your project and we will reply within a day.',
    h1: 'Contact us',
    body: `<div class="w-form"><form id="email-form" name="email-form" data-name="Email Form" method="get" data-wf-page-id="64a1b2c3d4e5f60718293a51" data-wf-element-id="9f8e7d6c"><label for="name">Name</label><input class="w-input" maxlength="256" name="name" data-name="Name" type="text" id="name"><label for="email">Email</label><input class="w-input" maxlength="256" name="email" data-name="Email" type="email" id="email" required><label for="message">Message</label><textarea id="message" name="message" maxlength="5000" data-name="Message" class="w-input"></textarea><input type="submit" data-wait="Please wait..." class="w-button" value="Send"></form><div class="w-form-done"><div>Thank you! Your submission has been received!</div></div><div class="w-form-fail"><div>Oops! Something went wrong.</div></div></div><p>Or email <a href="mailto:hello@example-studio.test">hello@example-studio.test</a>.</p>`,
  },
  { path: '/blog', title: 'Blog | Example Studio', description: 'Notes on websites, speed and marketing for clinics.', h1: 'Blog', body: '<a href="/post/why-your-clinic-needs-a-faster-site">Why your clinic needs a faster site</a> <a href="/post/five-landing-page-mistakes">Five landing page mistakes</a> <a href="/post/webflow-vs-wordpress">Webflow vs WordPress</a> <a href="/post/our-2025-year-in-review">Our 2025 year in review</a>' },
  { path: '/post/why-your-clinic-needs-a-faster-site', title: 'Why your clinic needs a faster site | Example Studio', description: 'Slow pages lose bookings. What to fix first.', h1: 'Why your clinic needs a faster site' },
  { path: '/post/five-landing-page-mistakes', title: 'Five landing page mistakes | Example Studio', description: 'The landing page mistakes we see most, and the fixes.', h1: 'Five landing page mistakes' },
  { path: '/post/webflow-vs-wordpress', title: 'Webflow vs WordPress | Example Studio', description: 'How we choose between Webflow and WordPress.', h1: 'Webflow vs WordPress' },
  { path: '/post/our-2025-year-in-review', title: 'Our 2025 year in review | Example Studio', description: 'Projects, numbers and lessons from 2025.', h1: 'Our 2025 year in review' },
  { path: '/about', title: 'About | Example Studio', description: 'A two-person studio on the South Coast.', h1: 'About the studio', body: '<div data-w-id="7c1f3a2e-5b4d-4e6f-8a9b-0c1d2e3f4a5b" style="opacity:0" class="about-intro"><h2>How we work</h2></div>' },
  { path: '/medical', title: 'Medical websites | Example Studio', description: 'Websites for medical practices that patients can use.', h1: 'Medical websites', body: `<img src="${WF_OTHER}/6a7b8c9d0e1f2a3b4c5d6e01_clinic-1.jpg" alt="Clinic reception">` },
  { path: '/team', title: 'Team | Example Studio', description: 'The people behind Example Studio.', h1: 'Our team' },
  { path: '/portfolio', title: 'Portfolio | Example Studio', description: 'Older portfolio page.', h1: 'Portfolio' },
  { path: '/privacy', title: 'Privacy policy | Example Studio', description: 'How Example Studio handles personal information.', h1: 'Privacy policy' },
];

const liveFiles = Object.fromEntries(liveDefs.map((d) => [d.path, livePage(d)]));
liveFiles['/robots.txt'] = { type: 'txt', body: 'User-agent: *\nAllow: /\n\nSitemap: %%LIVE_ORIGIN%%/sitemap.xml\n' };
liveFiles['/sitemap.xml'] = {
  type: 'xml',
  body: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${liveDefs
    .filter((d) => d.path !== '/privacy')
    .map((d) => `  <url><loc>%%LIVE_ORIGIN%%${d.path}</loc></url>`)
    .join('\n')}\n</urlset>\n`,
};

export const liveSite = {
  slash: 'strip',
  headers: {},
  redirects: [],
  files: liveFiles,
  notFound: html(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Not found | Example Studio</title></head><body><h1>Page not found</h1><p>The page you are looking for doesn't exist or has been moved.</p><p><a href="/">Back to the homepage</a></p>${'<!-- padding -->'.repeat(30)}</body></html>`),
};

// ---------- Preview (Astro on Cloudflare Pages) ----------

function previewPage({ path, title, description, h1, body = '', head = '', canonical }) {
  return html(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Astro v5.13.2">
<title>${title}</title>
${description ? `<meta name="description" content="${description}">` : ''}
<link rel="canonical" href="${canonical || `%%LIVE_ORIGIN%%${path}`}">
<meta property="og:title" content="${title}">
<meta property="og:image" content="%%LIVE_ORIGIN%%/og-default.png">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="stylesheet" href="/_astro/site.B7xQ2mLp.css">
${head}
</head>
<body>
<header class="site-header"><nav>
<a href="/">Example Studio</a>
<a href="/work">Work</a>
<a href="/services/web-design">Services</a>
<a href="/about">About</a>
<a href="/blog">Blog</a>
<a href="/contact">Contact</a>
</nav></header>
<main>
<h1>${h1}</h1>
${body}
</main>
<footer class="site-footer">
<div class="footer-instagram"><h2>Instagram</h2><div class="elfsight-app-5c1e2b3a-7d4f-4e2a-9b1c-0f6e8d2a4b7c" data-elfsight-app-lazy></div></div>
<p><a href="/privacy">Privacy</a> <a href="#">LinkedIn</a></p>
<p>© 2026 Example Studio</p>
</footer>
<script src="/vendor/elfsight-platform.js" defer></script>
</body>
</html>`);
}

const medicalImages = Array.from({ length: 12 }, (_, i) => {
  const n = i + 1;
  const id = `6a7b8c9d0e1f2a3b4c5d6e${String(n).padStart(2, '0')}`;
  return `<img src="${WF_OTHER}/${id}_clinic-${n}.jpg" srcset="${WF_OTHER}/${id}_clinic-${n}-p-500.jpg 500w, ${WF_OTHER}/${id}_clinic-${n}-p-800.jpg 800w" sizes="(max-width: 767px) 100vw, 50vw" alt="Clinic project ${n}" loading="lazy">`;
}).join('\n');

const previewDefs = [
  {
    path: '/',
    title: 'Example Studio | Websites for clinics and small businesses',
    description: 'Example Studio designs fast websites for clinics, practices and small businesses on the South Coast.',
    h1: 'Websites that bring in patients',
    head: `<script type="application/ld+json">{"@context":"https://schema.org","@type":"ProfessionalService","name":"Example Studio","url":"%%LIVE_ORIGIN%%/"}</script>`,
    body: '<section class="hero"><p>We design and build websites for clinics.</p><a href="/work/harbour-clinic/">Harbour Clinic</a> <a href="/medical/">Medical websites</a> <a href="/blog/">Read the blog</a></section><section><h2>Services</h2><p>Websites, speed and search for clinics.</p></section>',
  },
  {
    path: '/work/',
    title: 'Work | Example Studio',
    description: 'Selected website projects for clinics and local businesses.',
    h1: 'Our work',
    body: '<a href="/work/harbour-clinic/">Harbour Clinic</a> <a href="/work/coastal-dental/">Coastal Dental</a><section class="clients"><h2>Clients</h2><div class="client-logos" style="display:flex;gap:24px;width:1200px"><span>Harbour Clinic</span><span>Coastal Dental</span><span>Bay Physio</span><span>Southside Vets</span><span>Kiama Kids Dental</span></div></section>',
  },
  { path: '/work/harbour-clinic/', title: 'Project | Example Studio', description: 'Harbour Clinic: a faster booking site for a busy GP clinic.', h1: 'Harbour Clinic' },
  { path: '/work/coastal-dental/', title: 'Project | Example Studio', description: 'Coastal Dental: a new website with online booking.', h1: 'Coastal Dental' },
  { path: '/services/web-design/', title: 'Website design | Example Studio', description: 'Website design and development in Webflow and Astro.', h1: 'Website design', body: '<p>Prefer code? See <a href="/services/astro/">Astro websites</a>.</p>' },
  { path: '/services/astro/', title: 'Astro websites | Example Studio', description: 'Fast custom websites built with Astro.', h1: 'Astro websites', canonical: '%%PREVIEW_ORIGIN%%/services/astro/' },
  {
    path: '/contact/',
    title: 'Contact | Example Studio',
    description: 'Tell us about your project and we will reply within a day.',
    h1: 'Contact us',
    body: `<form action="https://api.web3forms.com/submit" method="POST" class="contact-form">
<input type="hidden" name="access_key" value="[PLACEHOLDER: Web3Forms access key]">
<input type="hidden" name="subject" value="New enquiry from the website">
<input type="checkbox" name="botcheck" class="hidden" style="display:none" tabindex="-1" autocomplete="off">
<label for="name">Name</label><input type="text" id="name" name="name" required>
<label for="email">Email</label><input type="email" id="email" name="email" required>
<label for="message">Message</label><textarea id="message" name="message" required></textarea>
<button type="submit">Send enquiry</button>
</form>
<p>Or email <a href="mailto:hello@example-studio.test">hello@example-studio.test</a>.</p>`,
  },
  { path: '/blog/', title: 'Blog | Example Studio', description: 'Notes on websites, speed and marketing for clinics.', h1: 'Blog', body: '<a href="/post/clinic-site-speed/">Why your clinic needs a faster site</a> <a href="/post/landing-page-mistakes/">Five landing page mistakes</a> <a href="/post/webflow-vs-wordpress-2026/">Webflow vs WordPress in 2026</a> <a href="/post/our-2025-year-in-review/">Our 2025 year in review</a>' },
  { path: '/post/clinic-site-speed/', title: 'Why your clinic needs a faster site | Example Studio', description: 'Slow pages lose bookings. What to fix first.', h1: 'Why your clinic needs a faster site' },
  { path: '/post/landing-page-mistakes/', title: 'Five landing page mistakes | Example Studio', description: 'The landing page mistakes we see most, and the fixes.', h1: 'Five landing page mistakes' },
  { path: '/post/webflow-vs-wordpress-2026/', title: 'Webflow vs WordPress in 2026 | Example Studio', description: 'How we choose between Webflow and WordPress this year.', h1: 'Webflow vs WordPress in 2026' },
  { path: '/post/our-2025-year-in-review/', title: 'Our 2025 year in review | Example Studio', description: 'Projects, numbers and lessons from 2025.', h1: 'Our 2025 year in review', body: '<p>2025 was our busiest year yet.</p><p>Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p>' },
  {
    path: '/about/',
    title: 'About | Example Studio',
    description: null,
    h1: 'About the studio',
    body: '<img src="/images/IMG_4821.png" width="600" height="400"><div data-w-id="7c1f3a2e-5b4d-4e6f-8a9b-0c1d2e3f4a5b" style="opacity:0;-webkit-transform:translate3d(0, 24px, 0);transform:translate3d(0, 24px, 0)" class="about-intro"><h2>How we work</h2><p>Small team, direct contact.</p></div><p>Meet <a href="/team-old">the team</a>.</p>',
  },
  { path: '/medical/', title: 'Medical websites | Example Studio', description: 'Websites for medical practices that patients can use.', h1: 'Medical websites', body: `<section class="gallery"><h2>Recent clinic projects</h2>${medicalImages}</section>` },
  { path: '/privacy/', title: 'Privacy policy | Example Studio', description: 'How Example Studio handles personal information.', h1: 'Privacy policy' },
];

const previewFiles = Object.fromEntries(previewDefs.map((d) => [d.path, previewPage(d)]));
previewFiles['/robots.txt'] = { type: 'txt', body: 'User-agent: *\nAllow: /\n\nSitemap: %%LIVE_ORIGIN%%/sitemap-index.xml\n' };
previewFiles['/sitemap-index.xml'] = { type: 'xml', body: '<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>%%LIVE_ORIGIN%%/sitemap-0.xml</loc></sitemap></sitemapindex>' };
previewFiles['/sitemap-0.xml'] = {
  type: 'xml',
  body: `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${[...previewDefs.map((d) => d.path), '/services/old-offer/']
    .map((p) => `<url><loc>%%LIVE_ORIGIN%%${p}</loc></url>`)
    .join('')}</urlset>`,
};
previewFiles['/_astro/site.B7xQ2mLp.css'] = {
  type: 'css',
  body: `body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#1d1d1f}main,header,footer{padding:16px 20px}nav{display:flex;flex-wrap:wrap;gap:12px}.hero{background:url('/_astro/hero.Dk3jR9sQ.svg') no-repeat right/contain;min-height:120px}.gallery img{max-width:100%;height:auto}img{max-width:100%;height:auto}.footer-instagram{min-height:0}`,
};
previewFiles['/_astro/hero.Dk3jR9sQ.svg'] = { type: 'svg', body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><circle cx="60" cy="60" r="50" fill="#0b5d63"/></svg>' };
previewFiles['/favicon.svg'] = { type: 'svg', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#0b5d63"/></svg>' };
previewFiles['/images/IMG_4821.png'] = { type: 'png', body: PNG };
previewFiles['/vendor/elfsight-platform.js'] = {
  type: 'js',
  body: "// Stand-in for Elfsight's platform script on an account that has used up its views.\n(function () {\n  console.error('[Elfsight] APP_VIEWS_LIMIT_REACHED: the views limit for this widget has been reached.');\n})();\n",
};

export const previewSite = {
  slash: 'add',
  headers: { server: 'cloudflare', 'cf-ray': '8f1c2d3e4a5b6c7d-SYD', 'cache-control': 'public, max-age=0, must-revalidate' },
  redirects: [
    ['/services/websites', '/services/web-design/', 301],
    ['/team', '/about/', 302],
    ['/portfolio', '/work', 301],
  ],
  files: previewFiles,
  notFound: html(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Page not found | Example Studio</title><link rel="stylesheet" href="/_astro/site.B7xQ2mLp.css"></head><body><main><h1>Page not found</h1><p>That page doesn't exist, or it has moved. Try the homepage or get in touch.</p><p><a href="/">Homepage</a> · <a href="/contact/">Contact</a></p></main>${'<!-- padding to a realistic page size -->'.repeat(20)}</body></html>`),
};
