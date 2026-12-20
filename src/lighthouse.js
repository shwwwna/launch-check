// Lighthouse runs, reduced to the scores, metrics and failing audits the report uses.
import lighthouse from 'lighthouse';
import desktopConfig from 'lighthouse/core/config/desktop-config.js';
import * as chromeLauncher from 'chrome-launcher';
import { proxySettings } from './browser.js';

function flatItems(details) {
  if (!details) return [];
  if (details.type === 'list') return (details.items || []).flatMap((x) => flatItems(x));
  if (Array.isArray(details.items)) return details.items;
  return [];
}

function label(item) {
  const e = item.entity;
  return (
    item.url ||
    item.source?.url ||
    (typeof e === 'string' ? e : e?.text) ||
    item.node?.snippet ||
    item.node?.nodeLabel ||
    item.label ||
    item.description ||
    ''
  );
}

function summarizeAudit(a, ref) {
  const items = flatItems(a.details);
  const savings = a.metricSavings ? Math.max(0, ...Object.values(a.metricSavings).filter(Number.isFinite)) : 0;
  return {
    id: a.id,
    title: a.title,
    display: a.displayValue || null,
    score: a.score,
    group: ref?.group || null,
    savingsMs: Math.round(savings),
    savingsBytes: a.details?.overallSavingsBytes || 0,
    count: items.length,
    items: items.slice(0, 5).map((it) => ({
      label: String(label(it)).slice(0, 160),
      ms: Math.round(it.wastedMs || it.mainThreadTime || it.blockingTime || 0) || null,
      bytes: Math.round(it.wastedBytes || it.transferSize || 0) || null,
    })),
  };
}

function failing(lhr, category, skipGroups = []) {
  const refs = lhr.categories[category]?.auditRefs || [];
  return refs
    .filter((ref) => !skipGroups.includes(ref.group))
    .map((ref) => ({ ref, a: lhr.audits[ref.id] }))
    .filter(({ a }) => a && a.score !== null && a.score < 0.9 && !['notApplicable', 'manual', 'informative'].includes(a.scoreDisplayMode))
    .map(({ ref, a }) => summarizeAudit(a, ref));
}

export function summarize(lhr, formFactor) {
  const score = (id) => (lhr.categories[id] && lhr.categories[id].score != null ? Math.round(lhr.categories[id].score * 100) : null);
  const metric = (id) => {
    const a = lhr.audits[id];
    return a ? { value: a.numericValue ?? null, display: a.displayValue || null, score: a.score } : null;
  };
  return {
    formFactor,
    url: lhr.finalDisplayedUrl || lhr.finalUrl,
    version: lhr.lighthouseVersion,
    fetchTime: lhr.fetchTime,
    error: lhr.runtimeError ? lhr.runtimeError.message || lhr.runtimeError.code : null,
    warnings: lhr.runWarnings || [],
    scores: { performance: score('performance'), accessibility: score('accessibility'), 'best-practices': score('best-practices'), seo: score('seo') },
    metrics: {
      lcp: metric('largest-contentful-paint'),
      fcp: metric('first-contentful-paint'),
      tbt: metric('total-blocking-time'),
      cls: metric('cumulative-layout-shift'),
      si: metric('speed-index'),
    },
    perf: failing(lhr, 'performance', ['metrics', 'hidden']),
    accessibility: failing(lhr, 'accessibility'),
    bestPractices: failing(lhr, 'best-practices'),
    seo: failing(lhr, 'seo'),
  };
}

export async function runLighthouse(url, { formFactor = 'mobile', executablePath } = {}) {
  const flags = ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'];
  const proxy = proxySettings();
  if (proxy) {
    flags.push(`--proxy-server=${proxy.server}`);
    if (proxy.bypass.length) flags.push(`--proxy-bypass-list=${proxy.bypass.join(';')}`);
  }
  const chrome = await chromeLauncher.launch({ chromePath: executablePath || undefined, chromeFlags: flags, logLevel: 'silent' });
  try {
    const result = await lighthouse(
      url,
      { port: chrome.port, output: 'json', logLevel: 'error', onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'] },
      formFactor === 'desktop' ? desktopConfig : undefined,
    );
    return summarize(result.lhr, formFactor);
  } finally {
    await chrome.kill();
  }
}
