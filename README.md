# launch-check

Checks a new site against the one it replaces, before the DNS switch, and writes a fix plan: P0 (fix before the switch), P1 (launch week) and P2 (ongoing). Each finding has the problem, the fix and a prompt to paste into Claude Code, ending with a way to verify it.

It was built from a real Webflow-to-Astro migration plan, where 7 of the 9 launch blockers could have been found by a script. It knows Webflow, Astro and Cloudflare Pages best. It also runs on other stacks, with more general prompts.

```sh
launch-check https://my-site.pages.dev --live https://www.example.com
```

The run writes a report folder:

| File | What it is |
| --- | --- |
| `report.html` | The fix plan as a page, with homepage screenshots in `screenshots/`. |
| `report.md` | The same report in Markdown. |
| `findings.json` | Every finding, pass, checklist row and the raw data. |
| `redirects.txt` | Suggested 301s for old URLs that now return 404. Check each line before using it. |
| `old-urls.txt` | Every URL the live site served on the day of the run. Keep it: after the switch, it is the only list of the old URLs. |

## What it checks

| Area | Checks | Highest priority |
| --- | --- | --- |
| Old URLs | Every live URL (sitemap, links, `--urls`) on the new site: 200, one 301, or a 404, temporary redirect, chain or redirect to the homepage. Suggests targets for renamed slugs. | P0 |
| URL form | Trailing slashes in live URLs, served URLs, canonicals, sitemap and links; duplicate and 404 twins. | P0 |
| Indexing | `X-Robots-Tag` and robots meta, robots.txt, the preview open to Google, canonicals and sitemap on the preview host. | P0 |
| Tracking | GTM, GA4, Meta Pixel and others on the live site and the preview, including tags configured inside GTM containers; consent banners. | P0 |
| Forms | Placeholder Web3Forms keys, Formspree IDs, Netlify or Webflow forms on a new host, endpoints that 404; spam protection, labels. | P0 |
| Files | Images and files still on the old platform's CDN (Webflow site IDs), mixed content, broken files, cache headers, heavy images. | P0 |
| Rendering | Six key pages in Chromium at 1440, 390 and 320 px: blank widgets (Elfsight and others), JavaScript errors, failed requests, sideways scrolling, Webflow animation leftovers that keep content invisible. | P0 |
| DNS | Bare domain and www still on the old platform, where the nameservers are, SPF, DKIM, DMARC, CAA. | P0 |
| Content | Placeholder text, titles, descriptions, H1s, alt text, share images, structured data, `#` links, copyright year. | P0 (placeholder on the homepage) |
| Lighthouse | Mobile and desktop on the preview homepage, with the main causes of a low mobile score. | P1 |

The report also maps the findings onto a QA checklist (`src/checklist.js`), lists what still needs a person, and writes a launch-day checklist suited to the DNS setup.

## Install

Needs Node 22.19 or later and a Chromium or Chrome.

```sh
npm install
npm link                               # adds the launch-check command; or run node bin/launch-check.js
npx playwright-core install chromium   # skip if Chrome is installed; or pass --chrome <path>
```

The package is not on npm, so `npx launch-check` won't work.

The browser is chosen in this order: `--chrome` or `CHROME_PATH`, then Playwright's Chromium, then the system's Google Chrome.

## Use

Compare a preview with the live site. This is the main use, before a migration:

```sh
launch-check https://my-site.pages.dev --live https://www.example.com
```

Add the production domain when neither URL is on it, for example when the live site is on a staging copy. Add old URLs from outside the sitemap too: GA4 top landing pages, Search Console exports, an old sitemap.

```sh
launch-check https://my-site.pages.dev --live https://old.example.com \
  --domain www.example.com --urls landing-pages.txt
```

Check one site with no comparison, for example after the switch, using the URL list saved before it:

```sh
launch-check https://www.example.com --urls old-urls.txt
```

In CI, `--fail-on` sets the exit code: `0` means nothing at that level, `1` means findings at that level, and `2` means the run failed. The default level is `p0`.

```sh
launch-check "$PREVIEW" --live "$LIVE" --no-lighthouse --fail-on p0 --out report
```

`examples/launch-check.yml` is a manual GitHub Actions workflow that runs a check and uploads the report. It has not been run yet.

All options:

```text
--live <url>         The site being replaced. Enables old-URL, tracking and form checks.
--domain <host>      The production domain, when neither URL is on it (DNS, canonicals).
--urls <file>        Extra old URLs or paths, one per line.
--max-pages <n>      Pages to crawl per site (default 500).
--render <n>         Pages to render in Chromium (default 6). --no-render skips it.
--no-lighthouse      Skip Lighthouse.
--budget <score>     Mobile Performance target (default 80).
--dns-from <file>    Read DNS records from a JSON file instead of looking them up.
--no-dns             Skip DNS.
--external           Also check links to other sites.
--out <dir>          Report folder (default ./launch-check-<host>-<date>).
--json               Print the findings as JSON on stdout.
--fail-on <level>    p0 (default), p1, p2 or none.
-q, --quiet          No progress output.
--chrome <path>      Chrome or Chromium binary.
--concurrency <n>    Parallel requests (default 6).
```

### DNS records from a file

DNS is looked up with the system resolver, then DNS over HTTPS (dns.google). Where neither works, or to check records you plan to create, give them in a file with `--dns-from`:

```json
{
  "apex": { "A": ["198.202.211.1"], "NS": ["ns1.siteground.net"], "MX": [{ "priority": 1, "exchange": "aspmx.l.google.com" }], "TXT": ["v=spf1 include:_spf.google.com ~all"] },
  "www": { "CNAME": ["cdn.webflow.com"] },
  "dmarc": { "TXT": ["v=DMARC1; p=none"] },
  "dkimGoogle": { "TXT": [] },
  "dkimMs": { "CNAME": [] }
}
```

## Free scan page

`web/` is a public page for the same checks. A visitor enters their current site and the new one. They see how many launch blockers (P0) there are and the first three, with a button to message SN Studio. The rest of the report and the fixes never leave the server.

```sh
npm run web        # then open http://localhost:4200
```

| Setting | What it does |
| --- | --- |
| `PORT`, `HOST` | Where it listens. Default `4200` on `127.0.0.1`. |
| `IP_HEADER` | The header with the visitor's address, for the hourly limit. Behind Cloudflare, use `cf-connecting-ip`. Set it only if visitors can't reach the server directly, because they could fake it. |
| `SCANS_PER_HOUR` | Scans per visitor each hour. Default `6`; `0` for no limit. |
| `CHROME_SANDBOX=off` | Turns off Chromium's own sandbox. Leave it on: this page opens sites that strangers choose. It needs a user other than root. |

How it stays safe and small (the numbers are in `DEFAULTS` in `web/server.js`):

- **No private addresses.** The crawler and Chromium reach the internet only through `web/gate.js`, which refuses private addresses and any port except 80 and 443, redirects included.
- **One process per scan,** stopped after three minutes. Two scans run at once and ten can wait.
- **Limits:** 150 addresses per site, three pages opened in Chromium, 300 MB per scan and six scans an hour per visitor. Lighthouse is off.
- **Little kept.** Results are held in memory for a day at a link that's hard to guess. A restart clears them. The log has counts and times, not addresses, except when the program itself fails and logs the error.

### On Cloudflare, free

`wrangler.toml` puts it at `launch.bysnstudio.com` on Cloudflare's free plan. If a daily allowance runs out, scans stop until the next day (midnight UTC); nothing is charged.

- `web/public/` is served straight from Cloudflare.
- `ScanDesk` (`desk.js`, `scan.js`) takes requests, keeps the limits, runs one scan at a time and stores results for a day. If Cloudflare restarts it partway, the scan is run once more. A visitor's IP address is kept for the hourly limit and deleted within about two hours.
- `PageReader` (`reader.js`) reads pages, up to four addresses in a call, and sends back only the facts the checks need. That keeps a scan inside the free plan's 50 requests a call and 128 MB of memory.
- The browser is Cloudflare's Browser Run, which is free for ten minutes a day. If it can't open the site, the result says blank sections weren't checked.

| Limit | Where | Value |
| --- | --- | --- |
| Scans | `LIMITS` in `desk.js` | 4 an hour per visitor, 20 a day in all, 8 waiting |
| Size | `SIZE` in `scan.js` | 100 addresses per site, 3 pages in the browser, 3 minutes |

In the Cloudflare dashboard, connect this repo under Workers & Pages with the deploy command `npx wrangler deploy`. Every push to the production branch then deploys.

After a deploy, run one scan and look at the Worker's logs. `Incomplete: Rendering failed` gives the reason the browser didn't open the site.

To try it locally: `npx wrangler dev`. For the practice sites, take `global_fetch_strictly_public` out of `wrangler.toml` for the moment, run `npm run fixtures`, add `--var ALLOW:127.0.0.1:4101,127.0.0.1:4102`, and enter their full `http://` addresses. The simulator doesn't enforce the free plan's limits.

## Limits

- It reads the HTML that servers send. Only the rendered pages (six by default) run JavaScript, so content that only appears after scripts run is checked on those pages alone.
- It doesn't submit forms. It checks whether a form can send (endpoint, key, host) and leaves a real test enquiry to a person.
- Lighthouse runs on the homepage only, once per form factor. Scores move a few points between runs.
- Tags configured inside a GTM container are read from the public `gtm.js`. If that can't be downloaded, the finding says so rather than guessing.
- Redirect targets are suggestions from slug similarity. The report marks how confident each one is; check every line before using it.
- Copy accuracy, real phones and other browsers, keyboard use, consent behaviour, and pages behind logins or forms need a person. The report lists these under Needs a person.
- The HTML report loads Instrument Sans and Sofia Sans Condensed from Google Fonts. Offline, it falls back to system fonts.

## How it was tested

The tool was built in a sandbox that could not reach real client sites. It is tested against two local practice sites in `test/fixtures/sites.js`:

- a Webflow-like live site;
- an Astro preview on a mock of Cloudflare Pages, with the same launch blockers as the real migration.

`npm test` runs the unit tests, then a full run against the practice sites. The full run asserts three things:

- every planted P0, P1 and P2 is found at its priority;
- nothing unplanted is reported;
- the decoys are not flagged (a working redirect, a honeypot field, Webflow asset names, menu toggles).

```sh
npm test                          # unit, end-to-end and the free scan page, about a minute
LC_TEST_LIGHTHOUSE=1 npm test     # also runs Lighthouse
npm run fixtures                  # serve the practice sites on ports 4101 (live) and 4102 (preview)
```

`sample-report/` is a full run, Lighthouse included, against the practice sites. The first run on a real site is the first real test. Expect to tune wording and thresholds after it.

## Layout

```text
bin/launch-check.js     CLI entry
src/engine.js           crawl, render, Lighthouse and DNS, then the checks
src/run.js              runs the engine on a computer
src/checks/*.js         one module per area; each returns findings, passes and data
src/findings.js         finding shape, priority order, wording helpers
src/checklist.js        QA checklist mapping, needs-a-person list, launch-day steps
src/report/             summary text, Markdown, HTML and file output
web/                    the free scan page: server, scan process, network gate and public files
web/cloudflare/         the same page and scan on Cloudflare's free plan
test/                   unit tests, practice sites, end-to-end test
```

To add a check, write a module in `src/checks/` that returns `{ findings, passes, data }` and add it to `CHECKS` in `src/engine.js`. Give its finding ids a place in `RANK` in `src/findings.js` and in the checklist.
