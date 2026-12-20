// Command line: parse options, run the check, write the report, set the exit code.
import { parseArgs } from 'node:util';
import path from 'node:path';
import { runCheck, readUrlList, VERSION } from './run.js';
import { writeReports } from './report/index.js';

const HELP = `launch-check ${VERSION}

Checks a new site against the one it replaces before launch, and writes a
P0/P1/P2 fix plan with a Claude Code prompt for each finding.

Usage
  launch-check <new-site-url> --live <current-site-url> [options]
  launch-check <site-url> [options]          (one site, no comparison)

Comparison
  --live <url>         The site being replaced. Enables old-URL, tracking and form checks.
  --domain <host>      The production domain, when neither URL is on it (DNS, canonicals).
  --urls <file>        Extra old URLs or paths, one per line: GA4 landing pages,
                       Search Console exports, an old sitemap.

Coverage
  --max-pages <n>      Pages to crawl per site (default 500).
  --render <n>         Pages to render in Chromium (default 6). --no-render skips it.
  --no-lighthouse      Skip Lighthouse.
  --budget <score>     Mobile Performance target (default 80).
  --dns-from <file>    Read DNS records from a JSON file instead of looking them up.
  --no-dns             Skip DNS.
  --external           Also check links to other sites.

Output
  --out <dir>          Report folder (default ./launch-check-<host>-<date>).
  --json               Print the findings as JSON on stdout.
  --fail-on <level>    Exit 1 when there are findings at this level or above:
                       p0 (default), p1, p2 or none.
  -q, --quiet          No progress output.

Other
  --chrome <path>      Chrome or Chromium binary (default: Playwright's Chromium, then Chrome).
  --concurrency <n>    Parallel requests (default 6).
  -h, --help           Show this help.
  -v, --version        Show the version.

Exit codes: 0 nothing at the --fail-on level, 1 findings at that level, 2 the run failed.`;

const OPTIONS = {
  live: { type: 'string' },
  domain: { type: 'string' },
  urls: { type: 'string' },
  out: { type: 'string' },
  'max-pages': { type: 'string' },
  render: { type: 'string' },
  'no-render': { type: 'boolean' },
  'no-lighthouse': { type: 'boolean' },
  budget: { type: 'string' },
  'dns-from': { type: 'string' },
  'no-dns': { type: 'boolean' },
  external: { type: 'boolean' },
  json: { type: 'boolean' },
  'fail-on': { type: 'string' },
  quiet: { type: 'boolean', short: 'q' },
  chrome: { type: 'string' },
  concurrency: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
};

function asUrl(value, name) {
  const v = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  try {
    return new URL(v).href;
  } catch {
    throw new Error(`${name} isn't a valid URL: ${value}`);
  }
}

function asInt(value, name, min = 0) {
  if (value == null) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min) throw new Error(`${name} must be a whole number of at least ${min}`);
  return n;
}

const LEVELS = { p0: ['P0'], p1: ['P0', 'P1'], p2: ['P0', 'P1', 'P2'], none: [] };

export async function main(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  let values;
  let positionals;
  try {
    ({ values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true }));
  } catch (e) {
    stderr.write(`${e.message}\n\nRun launch-check --help for usage.\n`);
    return 2;
  }
  if (values.help) {
    stdout.write(`${HELP}\n`);
    return 0;
  }
  if (values.version) {
    stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (positionals.length !== 1) {
    stderr.write(`Give exactly one URL to check.\n\nRun launch-check --help for usage.\n`);
    return 2;
  }

  const tty = stderr.isTTY && !values.quiet;
  let lastProgress = false;
  const log = (msg, { progress = false } = {}) => {
    if (values.quiet) return;
    if (progress && !tty) return;
    if (tty && lastProgress) stderr.write('\r\x1b[2K');
    stderr.write(progress ? msg : `${msg}\n`);
    lastProgress = progress;
  };

  try {
    const failOn = (values['fail-on'] || 'p0').toLowerCase();
    if (!LEVELS[failOn]) throw new Error('--fail-on must be p0, p1, p2 or none');
    const preview = asUrl(positionals[0], 'The site URL');
    const live = values.live ? asUrl(values.live, '--live') : null;
    const urls = values.urls ? await readUrlList(values.urls) : [];
    const date = new Date().toISOString().slice(0, 10);
    const host = new URL(live || preview).host.replace(/[^a-z0-9.-]+/gi, '-');
    const outDir = path.resolve(values.out || `launch-check-${host}-${date}`);

    const result = await runCheck({
      preview,
      live,
      domain: values.domain || null,
      urls,
      outDir,
      maxPages: asInt(values['max-pages'], '--max-pages', 1) ?? 500,
      render: values['no-render'] ? 0 : (asInt(values.render, '--render', 0) ?? 6),
      lighthouse: !values['no-lighthouse'],
      budget: asInt(values.budget, '--budget', 1) ?? 80,
      dnsFrom: values['dns-from'] || null,
      dns: !values['no-dns'],
      chrome: values.chrome || null,
      concurrency: asInt(values.concurrency, '--concurrency', 1) ?? 6,
      external: Boolean(values.external),
      log,
    });
    if (tty && lastProgress) stderr.write('\r\x1b[2K');
    const files = await writeReports(result, outDir);

    const count = (sev) => result.findings.filter((f) => f.severity === sev).length;
    if (values.json) {
      stdout.write(`${JSON.stringify({ meta: result.meta, findings: result.findings }, null, 2)}\n`);
    } else {
      stdout.write(`\n${result.headline}\n`);
      stdout.write(`P0 ${count('P0')}  P1 ${count('P1')}  P2 ${count('P2')}\n`);
      for (const f of result.findings.filter((x) => x.severity === 'P0')) stdout.write(`  ${f.ref} ${f.title}\n`);
      for (const e of result.errors) stdout.write(`  Warning: ${e}\n`);
      stdout.write(`\nReport: ${files.html}\n`);
    }
    return result.findings.some((f) => LEVELS[failOn].includes(f.severity)) ? 1 : 0;
  } catch (e) {
    if (tty && lastProgress) stderr.write('\r\x1b[2K');
    stderr.write(`launch-check: ${e.message}\n`);
    if (process.env.LAUNCH_CHECK_DEBUG) stderr.write(`${e.stack}\n`);
    return 2;
  }
}
