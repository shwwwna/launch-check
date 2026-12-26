// Renders key pages in Chromium: console errors, failed requests, blank widgets, sideways scrolling, screenshots.
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { WIDGETS } from './html.js';
import { proxySettings } from './browser.js';

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900, mobile: false, shot: true, settle: 1200 },
  { name: 'mobile', width: 390, height: 844, mobile: true, shot: true, settle: 1200 },
  { name: 'small', width: 320, height: 640, mobile: true, settle: 400 },
  { name: 'desktop-dark', width: 1440, height: 900, dark: true, shot: true, homeOnly: true, settle: 600 },
  { name: 'mobile-dark', width: 390, height: 844, mobile: true, dark: true, shot: true, homeOnly: true, settle: 600 },
];

// Runs inside the page.
function probe(widgets) {
  const doc = document.documentElement;
  const vw = doc.clientWidth;
  const describe = (el) => {
    let s = el.tagName.toLowerCase();
    if (el.id) s += `#${el.id}`;
    const cls = [...el.classList].slice(0, 2);
    if (cls.length) s += `.${cls.join('.')}`;
    return s;
  };
  const labelOf = (el) => {
    let node = el.parentElement;
    for (let depth = 0; node && depth < 4; depth++, node = node.parentElement) {
      const h = [...node.querySelectorAll('h1,h2,h3,h4,h5,h6')].find((x) => !el.contains(x));
      if (h) return h.textContent.trim().slice(0, 60);
    }
    return null;
  };
  const found = [];
  for (const [name, selector] of widgets) {
    for (const el of document.querySelectorAll(selector)) {
      const r = el.getBoundingClientRect();
      const unprocessed = el.tagName === 'BLOCKQUOTE';
      found.push({
        name,
        empty: unprocessed || el.children.length === 0 || r.height < 8,
        height: Math.round(r.height),
        label: labelOf(el),
        inFooter: Boolean(el.closest('footer')),
        inHeader: Boolean(el.closest('header, nav')),
        selector: describe(el),
      });
    }
  }
  const overflow = Math.max(0, doc.scrollWidth - vw);
  let culprit = null;
  if (overflow > 1) {
    const candidates = [];
    for (const el of document.body.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (!r.width || r.right <= vw + 1) continue;
      let clipped = false;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        if (getComputedStyle(p).overflowX !== 'visible') {
          clipped = true;
          break;
        }
      }
      if (clipped) continue;
      const parent = el.parentElement;
      const parentFits = !parent || parent === document.body || parent.getBoundingClientRect().right <= vw + 1;
      candidates.push({ right: Math.round(r.right), width: Math.round(r.width), selector: describe(el), parentFits });
    }
    const starts = candidates.filter((c) => c.parentFits);
    const pool = starts.length ? starts : candidates;
    culprit = pool.sort((a, b) => b.right - a.right)[0] || null;
  }
  const ixHidden = [...document.querySelectorAll('[data-w-id]')]
    .filter((el) => {
      const cs = getComputedStyle(el);
      return cs.opacity === '0' || cs.visibility === 'hidden';
    })
    .map(describe);
  return { widgets: found, overflow, culprit, ixHidden, docWidth: doc.scrollWidth, viewport: vw };
}

// proxy: { server, bypass: [] } to use instead of the one in the environment. sandbox: keep Chromium's own sandbox on.
export async function renderPages({ urls, homeUrl, outDir, browser: browserOpts = {}, proxy = proxySettings(), sandbox = false, onProgress = () => {} }) {
  const browser = await chromium.launch({
    ...browserOpts,
    chromiumSandbox: sandbox,
    // WebRTC would otherwise send UDP around the proxy. Chromium reads the first switch, its headless shell the second.
    args: proxy ? ['--webrtc-ip-handling-policy=disable_non_proxied_udp', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'] : [],
    proxy: proxy ? { server: proxy.server, bypass: proxy.bypass.join(',') || undefined } : undefined,
  });
  const results = [];
  try {
    for (const url of urls) {
      const isHome = url === homeUrl;
      const entry = { url, views: {} };
      for (const vp of VIEWPORTS) {
        if (vp.homeOnly && !isHome) continue;
        const context = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
          isMobile: Boolean(vp.mobile),
          hasTouch: Boolean(vp.mobile),
          deviceScaleFactor: vp.shot && isHome ? 2 : 1,
          colorScheme: vp.dark ? 'dark' : 'light',
        });
        const page = await context.newPage();
        const consoleErrors = [];
        const pageErrors = [];
        const failed = [];
        page.on('console', (m) => {
          if (m.type() === 'error') consoleErrors.push({ text: m.text().slice(0, 400), source: m.location()?.url || '' });
        });
        page.on('pageerror', (e) => pageErrors.push(String(e?.message || e).slice(0, 400)));
        page.on('requestfailed', (r) => failed.push({ url: r.url(), type: r.resourceType(), error: r.failure()?.errorText || 'failed' }));
        page.on('response', (r) => {
          if (r.status() >= 400) failed.push({ url: r.url(), type: r.request().resourceType(), status: r.status() });
        });
        let navError = null;
        try {
          await page.goto(url, { waitUntil: 'load', timeout: 45000 });
          await page.waitForTimeout(vp.settle);
        } catch (e) {
          navError = String(e.message || e).split('\n')[0];
        }
        let measured = null;
        try {
          measured = await page.evaluate(probe, WIDGETS);
        } catch (e) {
          measured = { error: String(e.message || e).split('\n')[0] };
        }
        let shot = null;
        if (vp.shot && isHome && outDir) {
          await mkdir(path.join(outDir, 'screenshots'), { recursive: true });
          shot = `screenshots/home-${vp.name}.jpg`;
          try {
            await page.screenshot({ path: path.join(outDir, shot), type: 'jpeg', quality: 72 });
          } catch {
            shot = null;
          }
        }
        entry.views[vp.name] = { navError, consoleErrors, pageErrors, failed, probe: measured, shot };
        await context.close();
      }
      results.push(entry);
      onProgress(results.length);
    }
  } finally {
    await browser.close();
  }
  return results;
}
