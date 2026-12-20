// The words at the top of the report: title, headline, day-one sentence, speed sentence, Lighthouse table.
import { countWord, listText, PRIORITY_MEANING } from '../findings.js';

const CATEGORY_LABELS = { performance: 'Performance', accessibility: 'Accessibility', 'best-practices': 'Best practices', seo: 'SEO' };

export function summarize(result) {
  const { findings, meta, data } = result;
  const by = (sev) => findings.filter((f) => f.severity === sev);
  const p0 = by('P0');
  const host = meta.productionHost || meta.liveHost || meta.previewHost;
  const title = meta.migrating ? `${host} rebuild: launch fix plan` : `${host}: launch check`;

  const newThing = meta.previewPlatform ? `The ${meta.previewPlatform} rebuild` : 'The new site';
  const oldThing = meta.livePlatform && meta.livePlatform !== meta.previewPlatform ? `the ${meta.livePlatform} site` : 'the current site';
  const n = countWord(p0.length, { lower: true });
  let headline;
  if (meta.migrating) headline = p0.length ? `${newThing} can replace ${oldThing} once ${n} P0 item${p0.length === 1 ? ' is' : 's are'} fixed.` : `${newThing} is ready to replace ${oldThing}: no P0 items.`;
  else headline = p0.length ? `${host} has ${n} P0 item${p0.length === 1 ? '' : 's'} to fix before launch.` : `${host} has no P0 items.`;

  const dayOne = p0.filter((f) => f.dayOne && f.phrase);
  let dayOneSentence = '';
  if (dayOne.length === p0.length && p0.length > 1) dayOneSentence = `All ${countWord(p0.length, { lower: true })} would hurt on day one: ${listText(dayOne.map((f) => f.phrase), 6)}.`;
  else if (dayOne.length === 1) dayOneSentence = `One would hurt on day one: ${dayOne[0].phrase}.`;
  else if (dayOne.length > 1) dayOneSentence = `${countWord(dayOne.length)} would hurt on day one: ${listText(dayOne.map((f) => f.phrase), 6)}.`;

  const lh = data.lighthouse;
  const speed = findings.find((f) => f.id === 'lh-mobile-speed');
  let speedSentence = '';
  if (speed) {
    const causes = findings.filter((f) => f.id.startsWith('lh-') && f.id !== 'lh-mobile-speed' && f.severity === 'P1').slice(0, 3);
    speedSentence = `${p0.length ? 'After that, mobile' : 'Mobile'} speed is the main gap: Performance ${lh?.table?.[0]?.mobile} on mobile against a target of ${lh?.budget}.${causes.length ? ` The biggest causes are ${listText(causes.map((c) => c.title.toLowerCase()))}.` : ''}`;
  } else if (lh?.table?.[0]?.mobile != null) {
    speedSentence = `Mobile speed is within budget (Performance ${lh.table[0].mobile} against ${lh.budget}).`;
  }

  const table = lh?.table ? lh.table.map((r) => ({ label: CATEGORY_LABELS[r.key], mobile: r.mobile, desktop: r.desktop })) : null;
  const priorities = ['P0', 'P1', 'P2'].map((sev) => ({ sev, meaning: PRIORITY_MEANING[sev], count: by(sev).length }));
  const hostName = meta.stack?.hostName && meta.stack.hostName !== 'the host' ? meta.stack.hostName : null;
  const usingPrompts = `Using the prompts: each fix has a prompt to paste into Claude Code at the repo root. Run one at a time on a branch, read the diff, and check the ${hostName ? `${hostName} ` : ''}preview before merging. Each prompt ends with a way to verify it.`;

  const firstDayOne = p0.findIndex((f) => !f.dayOne);
  const dayOneCount = firstDayOne === -1 ? p0.length : firstDayOne;
  let p0Intro = `${countWord(p0.length)} item${p0.length === 1 ? '' : 's'}.`;
  if (dayOneCount > 0 && dayOneCount < p0.length) p0Intro += ` ${dayOneCount === 1 ? 'P0.1 loses' : `P0.1 to P0.${dayOneCount} lose`} leads, data or rankings on day one; the rest break later or mislead.`;
  else if (dayOneCount === p0.length && p0.length) p0Intro += ` ${p0.length === 1 ? 'It loses' : 'Each loses'} leads, data or rankings on day one.`;

  return { title, headline, dayOneSentence, speedSentence, table, priorities, usingPrompts, p0Intro };
}

// P1 splits into speed and the rest, as the launch plan does.
export function isSpeed(f) {
  return f.id === 'cache-short' || (f.id.startsWith('lh-') && !['lh-accessibility', 'lh-seo', 'lh-best-practices'].includes(f.id));
}

export function speedTargets(result) {
  const lh = result.data.lighthouse;
  const m = lh?.metrics;
  if (!m) return null;
  const today = [lh.table?.[0]?.mobile, m.lcp?.display, m.tbt?.display].filter((x) => x != null && x !== '');
  return `Targets: mobile Performance ${lh.budget} or higher, LCP under 2.5 s, total blocking time under 200 ms.${today.length === 3 ? ` Today they are ${today[0]}, ${today[1]} and ${today[2]}.` : ''}`;
}
