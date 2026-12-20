// Writes every output: report.html, report.md, findings.json, redirects.txt and old-urls.txt.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { renderMarkdown } from './markdown.js';
import { renderHtml } from './html.js';
import { summarize } from './summary.js';

export async function writeReports(result, outDir) {
  await mkdir(outDir, { recursive: true });
  const s = summarize(result);
  result.headline = [s.headline, s.dayOneSentence].filter(Boolean).join(' ');
  const files = {
    html: path.join(outDir, 'report.html'),
    md: path.join(outDir, 'report.md'),
    json: path.join(outDir, 'findings.json'),
    redirects: path.join(outDir, 'redirects.txt'),
    oldUrls: path.join(outDir, 'old-urls.txt'),
  };
  await writeFile(files.md, renderMarkdown(result));
  await writeFile(files.html, renderHtml(result));
  await writeFile(
    files.json,
    JSON.stringify(
      {
        meta: result.meta,
        summary: s,
        findings: result.findings,
        passes: result.passes,
        checklist: result.checklist,
        launchDay: result.launchDay,
        needsPerson: result.needsPerson,
        notes: result.notes,
        errors: result.errors,
        data: result.data,
      },
      null,
      2,
    ),
  );
  const lines = result.data.parity?.redirectLines || [];
  await writeFile(files.redirects, lines.length ? `# Suggested 301s from launch-check. Check each line before adding it.\n${lines.join('\n')}\n` : '# No redirects suggested.\n');
  // Every URL the live site served today. After the switch the old site is gone, so this list is the only record;
  // pass it back with --urls to check the redirects on the real domain.
  const oldPaths = result.data.parity?.oldPaths || [];
  if (oldPaths.length) {
    const from = result.meta.liveOrigin || result.meta.productionOrigin || '';
    await writeFile(files.oldUrls, `# URLs served by ${from} on ${result.meta.date}, saved by launch-check.\n# After launch: launch-check ${result.meta.productionOrigin || '<production url>'} --urls old-urls.txt\n${oldPaths.join('\n')}\n`);
  } else delete files.oldUrls;
  return files;
}
