// Runs a launch check on this computer: Node's network, a local Chrome and Lighthouse.
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { createFetcher } from './http.js';
import { proxiedSend } from './proxy.js';
import { renderPages } from './render.js';
import { runLighthouse } from './lighthouse.js';
import { collectDns } from './dns.js';
import { resolveBrowser } from './browser.js';
import { checkSites } from './engine.js';
import { toUrl } from './util/url.js';

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
export const VERSION = pkg.version;

// One URL or path per line; # starts a comment. Full URLs are reduced to their path.
export async function readUrlList(file) {
  const text = await readFile(file, 'utf8');
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim().split(/[\s,]+/)[0];
    if (!line) continue;
    const u = toUrl(line, 'http://placeholder.invalid');
    if (u) out.push(u.pathname + u.search);
  }
  return [...new Set(out)];
}

// A dark-mode shot identical to the light one only says the site has no dark mode: keep one sentence, not the file.
async function dropSameInDark(result, outDir) {
  for (const dark of result.screenshots.filter((x) => x.name.endsWith('-dark'))) {
    const light = result.screenshots.find((x) => x.name === dark.name.replace(/-dark$/, ''));
    if (!light) continue;
    try {
      const [a, b] = await Promise.all([readFile(path.join(outDir, light.file)), readFile(path.join(outDir, dark.file))]);
      if (!a.equals(b)) continue;
      result.sameInDark.push(light.name);
      result.screenshots = result.screenshots.filter((x) => x !== dark);
      await rm(path.join(outDir, dark.file), { force: true });
    } catch {
      // keep both
    }
  }
}

// proxy: an http:// proxy URL that every request must go through. Without it, requests go out directly.
export async function runCheck({ outDir = null, lighthouse = true, dns = true, chrome = null, concurrency = 6, proxy = null, sandbox = false, maxBody, ...opts }) {
  const browser = resolveBrowser(chrome);
  const result = await checkSites(opts, {
    version: VERSION,
    fetcher: createFetcher({ concurrency, maxBody, ...(proxy ? { send: proxiedSend(proxy) } : {}) }),
    renderPages: (job) => renderPages({ ...job, outDir, browser, ...(proxy ? { proxy: { server: proxy, bypass: ['<-loopback>'] } } : {}), sandbox }),
    runLighthouse: lighthouse ? (target, { formFactor }) => runLighthouse(target, { formFactor, executablePath: browser.executablePath }) : null,
    collectDns: dns ? (domain) => collectDns(domain, { fromFile: opts.dnsFrom }) : null,
  });
  if (outDir) await dropSameInDark(result, outDir);
  return result;
}
