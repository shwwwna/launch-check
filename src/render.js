// Starts Chromium on this computer and renders key pages in it.
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { proxySettings } from './browser.js';
import { renderIn } from './render-pages.js';

// proxy: { server, bypass: [] } to use instead of the one in the environment. sandbox: keep Chromium's own sandbox on.
export async function renderPages({ urls, homeUrl, outDir, browser: browserOpts = {}, proxy = proxySettings(), sandbox = false, onProgress = () => {} }) {
  const browser = await chromium.launch({
    ...browserOpts,
    chromiumSandbox: sandbox,
    // WebRTC would otherwise send UDP around the proxy. Chromium reads the first switch, its headless shell the second.
    args: proxy ? ['--webrtc-ip-handling-policy=disable_non_proxied_udp', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'] : [],
    proxy: proxy ? { server: proxy.server, bypass: proxy.bypass.join(',') || undefined } : undefined,
  });
  const shoot = async (page, name) => {
    await mkdir(path.join(outDir, 'screenshots'), { recursive: true });
    const shot = `screenshots/home-${name}.jpg`;
    try {
      await page.screenshot({ path: path.join(outDir, shot), type: 'jpeg', quality: 72 });
      return shot;
    } catch {
      return null;
    }
  };
  try {
    return await renderIn(browser, { urls, homeUrl, shoot: outDir ? shoot : null, onProgress });
  } finally {
    await browser.close();
  }
}
