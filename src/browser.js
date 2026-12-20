// Which Chrome to drive, and the proxy settings to give it.
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

// --chrome / CHROME_PATH, then Playwright's own Chromium if installed, then the system's Google Chrome.
export function resolveBrowser(chromePath) {
  const explicit = chromePath || process.env.CHROME_PATH;
  if (explicit) return { executablePath: explicit };
  try {
    const managed = chromium.executablePath();
    if (managed && existsSync(managed)) return { executablePath: managed };
  } catch {
    // not installed
  }
  return { channel: 'chrome' };
}

export function proxySettings() {
  const server = process.env.HTTPS_PROXY || process.env.https_proxy;
  if (!server) return null;
  const bypass = (process.env.NO_PROXY || process.env.no_proxy || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && !s.includes('/'));
  return { server, bypass };
}
