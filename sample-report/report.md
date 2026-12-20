# www.example-studio.test rebuild: launch fix plan

2026-12-20 · launch-check 0.1.0

## Summary

The Astro rebuild can replace the Webflow site once nine P0 items are fixed. Three would hurt on day one: the contact form can't send, analytics would stop and 4 URLs from the live site would return 404.

Mobile speed is within budget (Performance 100 against 80).

| Lighthouse, homepage | Mobile | Desktop |
| --- | --- | --- |
| Performance | 100 | 100 |
| Accessibility | 100 | 100 |
| Best practices | 96 | 96 |
| SEO | 100 | 100 |

Priorities

- P0: before the DNS switch (9 items).
- P1: launch week or the fortnight after (8 items).
- P2: ongoing (6 items).

Using the prompts: each fix has a prompt to paste into Claude Code at the repo root. Run one at a time on a branch, read the diff, and check the Cloudflare Pages preview before merging. Each prompt ends with a way to verify it.

## P0: fix before the DNS switch

Nine items. P0.1 to P0.3 lose leads, data or rankings on day one; the rest break later or mislead.

### P0.1 The contact form can't send

Problem: /contact/ posts to Web3Forms, but the access key is still "[PLACEHOLDER: Web3Forms access key]". Every enquiry would fail.

Fix: create a Web3Forms access key for the inbox that should receive enquiries, add it as a Cloudflare Pages environment variable (Production and Preview), redeploy, then send a real test enquiry.

Prompt:

```text
The form on /contact/ posts to Web3Forms, but access_key is "[PLACEHOLDER: Web3Forms access key]", so every submission is rejected.

1. Read the key from an environment variable: render import.meta.env.PUBLIC_WEB3FORMS_KEY into the hidden access_key input instead of the hard-coded value.
2. Fail the build with a clear message if PUBLIC_WEB3FORMS_KEY is missing or isn't a UUID, so a placeholder can't ship again.
3. Add PUBLIC_WEB3FORMS_KEY= to .env.example. Keep the real key out of the repo; I'll add it in Cloudflare Pages > Settings > Environment variables for Production and Preview.

Verify: build without the variable and confirm it fails with that message; build with a test UUID and confirm the rendered access_key matches it. After the real key is added and the site redeployed, send a test enquiry from /contact/ and confirm it arrives.
```

<details><summary>Evidence</summary>

| Form | Pages | Problem |
| --- | --- | --- |
| https://api.web3forms.com/submit | /contact/ | posts to Web3Forms, but the access key is still "[PLACEHOLDER: Web3Forms access key]" |

</details>

### P0.2 Analytics would stop at launch

Problem: the live site runs Google Tag Manager (GTM-TEST123), GA4 (G-TESTGA4X1) and the Meta Pixel (1234567890123456). On Webflow, GA4 and the Meta Pixel are often added through the built-in integrations (Site settings > Integrations) rather than custom code; if so, copying the custom code won't bring them across. The new site has no tracking at all.

Fix: add GTM only. Then, in GTM, make sure GA4 and the Meta Pixel each fire once on every page, and publish the container. Check GTM before launch so nothing fires twice.

Prompt:

```text
Add Google Tag Manager container GTM-TEST123 to every page: the script as high in the <head> as possible, and the noscript iframe immediately after <body> opens. Keep the container ID in one constant in the site config. Do not add gtag.js or the Meta Pixel directly; they will be configured inside GTM.

Verify: build, then confirm GTM-TEST123 appears once in the head and once in the noscript on the homepage, /contact/ and /work/harbour-clinic/.
```

<details><summary>Evidence</summary>

| Tag | Live site | Preview |
| --- | --- | --- |
| Google Tag Manager GTM-TEST123 | 17 pages | missing |
| GA4 G-TESTGA4X1 | 17 pages | missing |
| Meta Pixel 1234567890123456 | 17 pages | missing |

</details>

### P0.3 Four old URLs return 404

Problem: 4 URLs that work on the live site have no page or redirect on the new site: 3 under /post/ and 1 under /services/. Any links or rankings they have would be lost.

Fix: add 301s. The table suggests a target for 3 of them, written without a trailing slash to match the live site's URLs; check any not marked high. One has no close match, so pick its target by hand. Before launch, also run GA4's top landing pages and Search Console's indexed URLs through --urls, in case older URLs exist outside the sitemap.

Prompt:

```text
Add these permanent redirects to public/_redirects (one "from to 301" rule per line), keeping any existing rules:

/post/why-your-clinic-needs-a-faster-site /post/clinic-site-speed 301
/post/five-landing-page-mistakes /post/landing-page-mistakes 301
/post/webflow-vs-wordpress /post/webflow-vs-wordpress-2026 301

These had no close match on the new site. Ask me which page each should go to before adding a rule:

/services/healthcare

Verify: deploy the preview, then run curl -sI on each old URL and confirm a single 301 whose location returns 200.
```

<details><summary>Evidence</summary>

| Old URL | Found via | New site | Suggested target |
| --- | --- | --- | --- |
| /services/healthcare | sitemap | 404 | no close match |
| /post/why-your-clinic-needs-a-faster-site | sitemap, link | 404 | /post/clinic-site-speed (medium) |
| /post/five-landing-page-mistakes | sitemap, link | 404 | /post/landing-page-mistakes (high) |
| /post/webflow-vs-wordpress | sitemap, link | 404 | /post/webflow-vs-wordpress-2026 (high) |

</details>

### P0.4 Trailing slashes conflict

Problem: the live site's URLs have no trailing slash (/work), but the preview serves pages at /work/ and Cloudflare Pages 308-redirects /work to /work/. Sitemap URLs and canonicals use /work/; internal links (16 unique paths) mix both (7 /work, 9 /work/). Launching as-is changes every URL Google has indexed and sends mixed signals.

Fix: no trailing slash everywhere, matching the live site.

Prompt:

```text
Make every URL match the live site, which uses no trailing slash (/work).

1. In astro.config.mjs set trailingSlash: 'never' and build: { format: 'file' }.
2. Make canonical URLs and sitemap entries https://www.example-studio.test<path> with no .html and no trailing slash. The homepage stays https://www.example-studio.test/.
3. Remove trailing slashes from internal links in components and Markdown content, and from targets in public/_redirects.

Verify: build, then confirm dist contains work.html and services/astro.html and no work/index.html; no canonical ends in "/" (except the homepage) or contains ".html"; sitemap URLs match the canonicals. After deploy, curl -sI <preview>/work returns 200 and <preview>/work/ redirects to /work.
```

<details><summary>Evidence</summary>

| Signal | Form used | Count |
| --- | --- | --- |
| Live site URLs | /work | 16 |
| Preview pages (after redirects) | /work/ | 14 |
| Preview internal links | mostly /work/ (7 /work, 9 /work/) | 16 |
| Preview sitemap URLs | /work/ | 15 |
| Preview canonicals | /work/ | 14 |
| Requesting /work | 308 to /work/ |  |
| Requesting /blog | 308 to /blog/ |  |
| Requesting /about | 308 to /about/ |  |

</details>

### P0.5 One canonical points at the preview domain

Problem: on /services/astro/ the canonical URL is on 127.0.0.1:4102. After launch it would tell Google the real page is the preview copy.

Fix: build every canonical from the production domain (www.example-studio.test).

Prompt:

```text
Canonical URLs must use the production domain, never 127.0.0.1:4102.

1. In astro.config.mjs set site: 'https://www.example-studio.test'.
2. Build canonicals from it (new URL(Astro.url.pathname, Astro.site)), not from the request URL.
3. Search src/ for hard-coded "127.0.0.1:4102" and replace each with the site setting.

Verify: build, then grep -r "127.0.0.1:4102" dist/ returns nothing.
```

<details><summary>Evidence</summary>

| Page | Canonical |
| --- | --- |
| /services/astro/ | http://127.0.0.1:4102/services/astro/ |

</details>

### P0.6 /medical/ loads its images from another Webflow site

Problem: /medical/ has 36 file references (images, with srcset variants) on cdn.prod.website-files.com under site ID 6a7b8c9d0e1f2a3b4c5d6e7f, a different Webflow site from the live one (64a1b2c3d4e5f60718293a4b). They break if that site or its assets are deleted, and they skip Astro's image optimisation.

Fix: self-host them before any Webflow site is cancelled.

Prompt:

```text
Self-host every file this site loads from cdn.prod.website-files.com (used on /medical/).

1. Find every reference to "cdn.prod.website-files.com" in src/ and public/, including srcset attributes, CSS url() rules and content files.
2. Download each file into src/assets/ (in a folder per page) and render images with Astro's <Image> or <Picture> component, so they get resized and served as modern formats. Files that must keep a fixed URL (PDFs, the favicon) go in public/.
3. Keep the alt text and dimensions the current markup has.

Verify: build, then grep -r "cdn.prod.website-files.com" src/ public/ dist/ returns nothing, and loading /medical/ with DevTools Network open shows no requests to cdn.prod.website-files.com.
```

<details><summary>Evidence</summary>

| File | Used on |
| --- | --- |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e01_clinic-1.jpg | /medical/ |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e01_clinic-1-p-500.jpg | /medical/ |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e01_clinic-1-p-800.jpg | /medical/ |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e02_clinic-2.jpg | /medical/ |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e02_clinic-2-p-500.jpg | /medical/ |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e02_clinic-2-p-800.jpg | /medical/ |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e03_clinic-3.jpg | /medical/ |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e03_clinic-3-p-500.jpg | /medical/ |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e03_clinic-3-p-800.jpg | /medical/ |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e04_clinic-4.jpg | /medical/ |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e04_clinic-4-p-500.jpg | /medical/ |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e04_clinic-4-p-800.jpg | /medical/ |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e05_clinic-5.jpg | /medical/ |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e05_clinic-5-p-500.jpg | /medical/ |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e05_clinic-5-p-800.jpg | /medical/ |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e06_clinic-6.jpg | /medical/ |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e06_clinic-6-p-500.jpg | /medical/ |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e06_clinic-6-p-800.jpg | /medical/ |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e07_clinic-7.jpg | /medical/ |
| https://cdn.prod.website-files.com/6a7b8c9d0e1f2a3b4c5d6e7f/6a7b8c9d0e1f2a3b4c5d6e07_clinic-7-p-500.jpg | /medical/ |

16 more rows in findings.json.

</details>

### P0.7 The bare domain depends on Webflow

Problem: example-studio.test (no www) points at Webflow (A record 198.202.211.1), and Webflow does the redirect to www; www is a CNAME to cdn.webflow.com. DNS is at SiteGround and email is Google Workspace. When the Webflow plan ends, the bare domain stops working unless the records move first.

Fix: move the nameservers to Cloudflare (free plan), add both domains to the Pages project, and add a redirect rule from the bare domain to www. Cloudflare Pages can only serve a bare domain whose DNS is on Cloudflare. Copy every SiteGround record across first, especially MX and the email TXT records; steps are in the launch-day checklist.

No prompt: this is DNS work.

<details><summary>Evidence</summary>

| Name | Type | Value |
| --- | --- | --- |
| example-studio.test | A | 198.202.211.1 |
| example-studio.test | NS | ns1.siteground.net |
| example-studio.test | NS | ns2.siteground.net |
| example-studio.test | MX | 1 aspmx.l.google.com |
| example-studio.test | MX | 5 alt1.aspmx.l.google.com |
| example-studio.test | MX | 10 alt3.aspmx.l.google.com |
| example-studio.test | TXT | v=spf1 include:_spf.google.com ~all |
| example-studio.test | TXT | google-site-verification=Xx1Yy2Zz3-example-verification-token |
| www.example-studio.test | CNAME | cdn.webflow.com |
| _dmarc.example-studio.test | TXT | v=DMARC1; p=none; rua=mailto:dmarc-reports@example-studio.test |

</details>

### P0.8 127.0.0.1:4102 can be indexed

Problem: robots.txt allows everything and there's no noindex header. The canonicals point to the live domain, which limits the damage, but the 127.0.0.1:4102 copy stays online after launch.

Fix: send X-Robots-Tag: noindex on the preview hostname only, so it never reaches www.example-studio.test.

Prompt:

```text
Keep the pages.dev hostnames out of search results without affecting the real domain. Add to public/_headers:

https://:project.pages.dev/*
  X-Robots-Tag: noindex

https://:version.:project.pages.dev/*
  X-Robots-Tag: noindex

These rules only match pages.dev hostnames. Don't add a robots meta tag or a Disallow to robots.txt; both would ship to production.

Verify: after deploy, curl -sI http://127.0.0.1:4102/ shows x-robots-tag: noindex. After launch, curl -sI https://www.example-studio.test/ must not.
```

### P0.9 The footer Instagram section is blank

Problem: the Elfsight widget fails with APP_VIEWS_LIMIT_REACHED, leaving an empty block under "Instagram" on every page. That code means the Elfsight plan's view limit is used up, so the widget stops rendering until the limit resets or the plan is upgraded.

Fix: decide whether to keep Elfsight (upgrade the plan) or replace the widget with a static section; either way, never leave an empty block.

Prompt:

```text
The footer Instagram section is an Elfsight widget that renders empty (console: APP_VIEWS_LIMIT_REACHED).

Ask me first which way to go:
A. Keep Elfsight: I upgrade the plan, and you change no code.
B. Replace it: build a static component that shows six recent images from src/assets/instagram/ in a grid, each linking to the profile, then remove the Elfsight script and container.

Either way, make the section disappear if it has no content, so a failed embed never leaves a blank block.

Verify: load the homepage at 390px and 1440px wide and confirm the section shows images (or is absent), with no Elfsight errors in the console.
```

<details><summary>Evidence</summary>

| Page | Widget | Element |
| --- | --- | --- |
| / | Elfsight | div.elfsight-app-5c1e2b3a-7d4f-4e2a-9b1c-0f6e8d2a4b7c |
| /work/ | Elfsight | div.elfsight-app-5c1e2b3a-7d4f-4e2a-9b1c-0f6e8d2a4b7c |
| /services/web-design/ | Elfsight | div.elfsight-app-5c1e2b3a-7d4f-4e2a-9b1c-0f6e8d2a4b7c |
| /about/ | Elfsight | div.elfsight-app-5c1e2b3a-7d4f-4e2a-9b1c-0f6e8d2a4b7c |
| /blog/ | Elfsight | div.elfsight-app-5c1e2b3a-7d4f-4e2a-9b1c-0f6e8d2a4b7c |
| /contact/ | Elfsight | div.elfsight-app-5c1e2b3a-7d4f-4e2a-9b1c-0f6e8d2a4b7c |

</details>

## P1: mobile speed

Targets: mobile Performance 80 or higher, LCP under 2.5 s, total blocking time under 200 ms. Today they are 100, 0.8 s and 0 ms.

### P1.1 Cache static files

Problem: fingerprinted files in /_astro are served with public, max-age=0, must-revalidate, so repeat visits and page changes re-check everything (2 files checked).

Fix: cache fingerprinted files for a year; their names change whenever their content does.

Prompt:

```text
Add to public/_headers:

/_astro/*
  Cache-Control: public, max-age=31536000, immutable

Only fingerprinted build output goes under this rule; leave HTML and files in public/ on the default.

Verify: after deploy, curl -sI <preview>/_astro/site.B7xQ2mLp.css shows cache-control: public, max-age=31536000, immutable, and curl -sI <preview>/ doesn't.
```

<details><summary>Evidence</summary>

| File | Cache-Control |
| --- | --- |
| /_astro/site.B7xQ2mLp.css | public, max-age=0, must-revalidate |
| /_astro/hero.Dk3jR9sQ.svg | public, max-age=0, must-revalidate |

</details>

## P1: launch week

### P1.2 Placeholder text is still on /post/our-2025-year-in-review/

Problem: /post/our-2025-year-in-review/ shows "Lorem ipsum" ("...025 was our busiest year yet. Lorem ipsum dolor sit amet, consectetur a...").

Fix: replace it with the real copy, or unpublish the page until it exists.

Prompt:

```text
Placeholder text is still published:

/post/our-2025-year-in-review/: "Lorem ipsum"

Find each in the source or content files. Don't invent copy: list each spot with its surrounding text and ask me for the real wording, or mark the page as a draft so it doesn't build.

Verify: build, then grep -ri "lorem ipsum\|\[placeholder" dist/ returns nothing.
```

<details><summary>Evidence</summary>

| Page | Text | Context |
| --- | --- | --- |
| /post/our-2025-year-in-review/ | Lorem ipsum | 025 was our busiest year yet. Lorem ipsum dolor sit amet, consectetur a |

</details>

### P1.3 Content on /about/ stays invisible

Problem: an element on /about/ still carries Webflow's starting style (opacity 0 or hidden) and a data-w-id attribute. The Webflow script that animates it in isn't on the new site, so it never appears.

Fix: remove the leftover attributes and inline styles, or replace them with an animation that starts visible.

Prompt:

```text
Find every element in src/ with a data-w-id attribute (pages: /about/). Remove data-w-id and any inline style that hides it (opacity: 0, visibility: hidden, or an off-screen transform). If the reveal animation matters, add a CSS one that starts visible and respects prefers-reduced-motion.

Verify: build, then grep -r "data-w-id" src/ dist/ returns nothing, and the content shows with JavaScript disabled.
```

<details><summary>Evidence</summary>

| Page | Hidden elements | Found by |
| --- | --- | --- |
| /about/ | 1 | rendered page |

</details>

### P1.4 /work/ scrolls sideways on phones

Problem: /work/ is 830px wider than a 390px screen (901px at 320px); the element sticking out is <div.client-logos>. Visitors can drag the page sideways while scrolling.

Fix: constrain the element to the screen width.

Prompt:

```text
On /work/, the page is wider than the screen at 390px and 320px; the element sticking out is <div.client-logos>. Fix the element's width (max-width: 100%, flexible grid tracks, or wrapping long words and URLs). Don't hide the overflow on <body> or <html>.

Verify: open the page at 320px and 390px wide; document.documentElement.scrollWidth must equal clientWidth.
```

<details><summary>Evidence</summary>

| Page | Screen | Too wide by | Element |
| --- | --- | --- | --- |
| /work/ | 390px | 830px | div.client-logos |
| /work/ | 320px | 901px | div.client-logos |

</details>

### P1.5 One old URL uses a temporary redirect

Problem: /team redirects with a 302 to /about/. A 302 tells search engines the move is temporary, so the old URL keeps its place and the new page doesn't inherit it.

Fix: make it a 301.

Prompt:

```text
In public/_redirects, make these redirects permanent (301): /team.

Verify: curl -sI each old URL on the preview and confirm the first response is a 301.
```

<details><summary>Evidence</summary>

| Old URL | Hops | Ends at |
| --- | --- | --- |
| /team | 302 to /about/ | /about/ |

</details>

### P1.6 One old URL redirects more than once

Problem: /portfolio redirects twice: 301 to /work, then 308 to /work/. Each extra hop costs time and some link value. The last hop only adds or removes a trailing slash.

Fix: point the redirect straight at the final URL. Fixing the trailing-slash behaviour removes the extra hop too.

Prompt:

```text
In public/_redirects, point these redirects straight at their final URL:

/portfolio /work 301

Verify: each old URL now returns one 301 to a page that returns 200.
```

<details><summary>Evidence</summary>

| Old URL | Hops | Ends at |
| --- | --- | --- |
| /portfolio | 301 to /work, then 308 to /work/ | /work/ |

</details>

### P1.7 One internal link is broken

Problem: /about/ links to /team-old, which returns 404.

Fix: point the link at a page that exists, or remove it.

Prompt:

```text
Fix these broken internal links. For each, find the link in the source (components, layouts or Markdown content), work out which existing page it meant, and update it; if no page fits, remove the link and tell me.

/team-old (404), linked from /about/

Verify: build, then confirm none of these paths appears as a link target in dist.
```

<details><summary>Evidence</summary>

| Broken target | Status | Linked from |
| --- | --- | --- |
| /team-old | 404 | /about/ |

</details>

### P1.8 One sitemap URL doesn't return 200

Problem: /services/old-offer/ returns 404. A sitemap should list only final URLs that return 200; errors here make Google trust it less.

Fix: remove missing pages from the sitemap and list redirected ones by their final URL.

Prompt:

```text
These sitemap entries don't return 200:

/services/old-offer/: 404

Find where each comes from (a page file, a content entry, or the sitemap config's customPages) and remove it, or replace it with the page's final URL.

Verify: build, then confirm none of these paths is in the sitemap files.
```

<details><summary>Evidence</summary>

| Sitemap URL | Result |
| --- | --- |
| /services/old-offer/ | 404 |

</details>

## P2: polish and hygiene

6 small issues. The prompt below covers 5; the other needs a person.

| Ref | Issue | Where | Fix |
| --- | --- | --- | --- |
| P2.1 | One image has a camera-default file name | /about/ | rename it to describe the image (harbour-clinic-reception.jpg). |
| P2.2 | Pages sharing the same title | "Project \| Example Studio" on /work/harbour-clinic/ and /work/coastal-dental/ | a unique title per page, usually from the page or project name. |
| P2.3 | No meta description | /about/ | write one of 120 to 155 characters. |
| P2.4 | Images without alt text | 1 image on /about/ | describe each image in alt; use alt="" for purely decorative ones. |
| P2.5 | The "LinkedIn" link goes nowhere | "LinkedIn" on every page | give each its real destination, or make it a button if it opens something. |
| P2.6 | Email authentication is incomplete | DMARC is p=none (monitoring only) and no DKIM record at google._domainkey | turn on DKIM in the Google Admin console (Apps > Google Workspace > Gmail > Authenticate email), publish the TXT record it gives, then move DMARC to p=quarantine once the reports look clean. Do this after the nameserver move so it is only done once. |

Prompt:

```text
Work through these small fixes in order. Each ends with its own check. Stop and ask me if one needs a decision.

1. One image has a camera-default file name (P2.1)
Rename these image files to describe what they show, in lowercase words joined by hyphens, and update every reference in the source:

IMG_4821.png (used on /about/)

Verify: build, then confirm the old file names no longer appear in dist/ and the images still load.

2. Pages sharing the same title (P2.2)
These pages share a title:

"Project | Example Studio": /work/harbour-clinic/, /work/coastal-dental/

Give each page a unique title built from its own name (for project and post pages, the entry's title followed by the site name). Don't change H1s or slugs.

Verify: build, then confirm no two HTML files in dist share a <title>.

3. No meta description (P2.3)
Write a meta description of 120 to 155 characters for /about/, from the page's existing text with no new claims, and set og:description to match.

Verify: build, then confirm each of those pages has a meta description in that range.

4. Images without alt text (P2.4)
Add alt text to these images: a short description of what each shows, or alt="" if it's decorative.

/about/: /images/IMG_4821.png

Verify: build, then confirm every <img> on those pages has an alt attribute.

5. The "LinkedIn" link goes nowhere (P2.5)
These links point at "#" or nothing:

"LinkedIn" on every page

Give each its real destination (for a social link, the profile URL; ask me if you don't know it). If it opens something on the page, make it a <button>. If it has no destination yet, remove it rather than ship "#".

Verify: build, then search dist/ for href="#"; it should find nothing.
```

## Needs a person

- Send a real test enquiry from every form and confirm it reaches the right inbox; check spam settings and submission limits.
- In GTM Preview mode (or GA4 DebugView), confirm each tag fires once per page view, then check GA4 Realtime and Meta Events Manager after launch.
- If there is a cookie banner, confirm analytics and ads wait for consent.
- Read every page for copy that is wrong or contradicts the offer; this tool only catches placeholder text.
- Test on a real iPhone and Android phone, and in Safari, Firefox and Chrome: menus, forms, animations and embeds.
- Tab through the header, menu and forms with the keyboard; focus must always be visible.
- Back up the old site before the switch (site export and CMS CSVs).


## Launch-day checklist

Before the switch

1. Every P0 item is fixed, merged and checked on the preview. Re-run launch-check against the preview and confirm no P0 items remain.
2. Back up the Webflow site, and keep its plan for 30 days as a rollback. Don't delete it or its assets until nothing loads from its CDN.
3. Add the domain to Cloudflare (free plan). Before changing nameservers, check every record below exists in Cloudflare's DNS tab, especially MX (Google Workspace), SPF, DKIM, DMARC and verification TXT records. Set the website records to DNS only until the switch.
4. Lower the TTL on the current A and CNAME records to 300 seconds a day ahead, if the DNS host allows it.

The switch

1. At the domain registrar, change the nameservers from SiteGround to the two Cloudflare gives you.
2. In the Pages project, add www.example-studio.test and example-studio.test as custom domains, then add a 301 from example-studio.test to www.example-studio.test (a Cloudflare redirect rule).
3. Wait for the certificate, then load https://example-studio.test: it should 301 to https://www.example-studio.test in a single hop.

After the switch

1. Run launch-check https://www.example-studio.test --urls old-urls.txt to confirm redirects, canonicals and tracking on the real domain. old-urls.txt is in this report's folder: every URL the live site served on the day of this run.
2. Check GA4 Realtime shows visits and the Meta Pixel fires (Events Manager test events).
3. Send a test enquiry, and keep an eye on form submissions for the first 48 hours.
4. Submit the sitemap in Google Search Console and inspect the homepage and two key pages; watch the Pages and Not found reports for two weeks.
5. Confirm 127.0.0.1:4102 still sends X-Robots-Tag: noindex and the real domain doesn't.
6. After 30 days with no rollback, cancel the Webflow plan.

### DNS records today

From the records file given with --dns-from. Copy every one to the new DNS host before changing nameservers.

| Name | Type | Value |
| --- | --- | --- |
| example-studio.test | A | 198.202.211.1 |
| example-studio.test | NS | ns1.siteground.net |
| example-studio.test | NS | ns2.siteground.net |
| example-studio.test | MX | 1 aspmx.l.google.com |
| example-studio.test | MX | 5 alt1.aspmx.l.google.com |
| example-studio.test | MX | 10 alt3.aspmx.l.google.com |
| example-studio.test | TXT | v=spf1 include:_spf.google.com ~all |
| example-studio.test | TXT | google-site-verification=Xx1Yy2Zz3-example-verification-token |
| www.example-studio.test | CNAME | cdn.webflow.com |
| _dmarc.example-studio.test | TXT | v=DMARC1; p=none; rua=mailto:dmarc-reports@example-studio.test |

## Suggested redirects

Also written to redirects.txt. Check every line before adding it.

```text
/post/why-your-clinic-needs-a-faster-site /post/clinic-site-speed 301
/post/five-landing-page-mistakes /post/landing-page-mistakes 301
/post/webflow-vs-wordpress /post/webflow-vs-wordpress-2026 301
```

## Changed from the live site

Titles, descriptions and H1s that differ between the live page and its replacement.

| Page | What | Live | Preview |
| --- | --- | --- | --- |
| /work/harbour-clinic | Title | Harbour Clinic \| Example Studio | Project \| Example Studio |
| /work/coastal-dental | Title | Coastal Dental \| Example Studio | Project \| Example Studio |
| /services/websites | Description | Website design and development in Webflow. | Website design and development in Webflow and Astro. |
| /about | Description | A two-person studio on the South Coast. | (none) |

## What passed

- 11 of 17 old URLs resolve on the new site (1 directly, 10 through one permanent redirect).
- Missing pages return a styled 404 page.
- The homepage has structured data (JSON-LD).
- No JavaScript errors from the site's own code on 6 rendered pages.
- Mobile performance scores 100, within the budget of 80.
- Accessibility scores 100.
- Best practices scores 96.
- SEO scores 100.

## Checklist coverage

| Area | Item | How | Result |
| --- | --- | --- | --- |
| Site-wide | Favicon | Automatic | Passed |
| Site-wide | Sitemap | Automatic | P1.8 |
| Site-wide | robots.txt | Automatic | Passed |
| Site-wide | Styled 404 page | Automatic | Passed |
| Site-wide | Default share (OG) image | Automatic | Passed |
| Site-wide | Noindex off at launch, staging kept out of Google | Automatic | P0.8 |
| Site-wide | www and non-www: one 301s to the other | Needs a person | After the switch (launch-day checklist) |
| Site-wide | Analytics and Pixel firing | Partly automatic: Finds the tags; firing is checked in GA4 Realtime | P0.2 |
| Site-wide | Cookie banner, and consent actually blocks scripts | Partly automatic: Finds the banner; blocking needs a person | No banner on either site |
| Site-wide | 301s for changed slugs | Automatic | P0.3, P1.5, P1.6 |
| Site-wide | URL form matches the live site | Automatic | P0.4 |
| Site-wide | SSL certificate | Needs a person | After the switch (launch-day checklist) |
| Site-wide | No mixed content | Automatic | Passed |
| Site-wide | Privacy and terms links | Automatic | Passed |
| Site-wide | No files left on the old platform | Automatic | P0.6 |
| Site-wide | Minified CSS and JavaScript | Automatic | Passed |
| Site-wide | Fonts load well | Automatic | Passed |
| Site-wide | Lighthouse mobile at or above budget | Automatic | Passed |
| Site-wide | Static files cached | Automatic | P1.1 |
| Site-wide | Cross-browser and real-phone testing | Needs a person | Needs a person |
| Site-wide | DNS and MX records after changes | Automatic | P0.7, P2.6 |
| Site-wide | Backup before launch | Needs a person | Needs a person |
| Forms | Form can send (real key or endpoint) | Automatic | P0.1 |
| Forms | Spam protection | Automatic | Passed |
| Forms | Labels on every field | Automatic | Passed |
| Forms | Tested end to end, right recipients, submission limits | Needs a person | Needs a person |
| Per page | Links work | Automatic | P1.7 |
| Per page | No lorem ipsum or placeholder text | Automatic | P1.2 |
| Per page | Dates and copyright current | Automatic | Passed |
| Per page | No sideways scrolling at any width | Partly automatic: Rendered pages only, at 320 and 390 px | P1.4 |
| Per page | One H1, headings in order | Automatic | Passed |
| Per page | Alt text | Automatic | P2.4 |
| Per page | Keyboard focus visible | Needs a person | Needs a person |
| Per page | Colour contrast | Partly automatic: Homepage only | Passed |
| Per page | Unique titles | Automatic | P2.2 |
| Per page | Meta descriptions | Automatic | P2.3 |
| Per page | Canonical | Automatic | P0.5 |
| Per page | Structured data (JSON-LD) | Partly automatic: Homepage only | Passed |
| Per page | Descriptive image file names | Automatic | P2.1 |
| Per page | No "#" placeholder links; mailto links | Automatic | P2.5 |
| Per page | Interactions and embeds work | Partly automatic: Finds hidden content, blank embeds and errors; the feel needs a person | P0.9, P1.3 |
| Per page | Images compressed, lazy loading | Automatic | Passed |
| Per page | No layout shift | Partly automatic: Homepage only | Passed |
| Per page | CMS slugs and pagination | Partly automatic: Old slugs only | P0.3 |

## How this was checked

- Crawled 17 pages on the live site (http://127.0.0.1:4101) and 15 on the preview (http://127.0.0.1:4102), from the homepage, sitemaps and links.
- Made 85 HTTP requests in 29 seconds, following each redirect hop by hop.
- Rendered 6 pages in Chromium (/, /work/, /services/web-design/, /about/, /blog/, /contact/) at 1440, 390 and 320 px wide, recording console errors, failed requests, blank embeds and sideways scrolling.
- Ran Lighthouse 13.9.1 mobile and desktop on the preview homepage. Scores vary a few points between runs; treat them as a guide.
- Read DNS for example-studio.test from the records file given with --dns-from.
- Not covered: copy accuracy, real form submissions, consent behaviour, other browsers and real phones, logged-in or form-gated pages. See Needs a person.
