// Closest new URL for an old one, by slug similarity. Used to suggest redirect targets.
import { stripSlash } from './url.js';

function bigrams(s) {
  const t = s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const out = new Map();
  for (let i = 0; i < t.length - 1; i++) {
    const g = t.slice(i, i + 2);
    out.set(g, (out.get(g) || 0) + 1);
  }
  return out;
}

export function dice(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const A = bigrams(a);
  const B = bigrams(b);
  let shared = 0;
  let total = 0;
  for (const [g, n] of A) {
    shared += Math.min(n, B.get(g) || 0);
    total += n;
  }
  for (const n of B.values()) total += n;
  return total ? (2 * shared) / total : 0;
}

export function jaccard(a, b) {
  const A = new Set(a.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  const B = new Set(b.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  if (!A.size || !B.size) return 0;
  let shared = 0;
  for (const t of A) if (B.has(t)) shared++;
  return shared / (A.size + B.size - shared);
}

const segments = (p) => stripSlash(p.split('?')[0]).split('/').filter(Boolean);

// Returns { path, confidence: 'high' | 'medium' | 'section', score } or null.
export function suggestTarget(oldPath, candidates) {
  const os = segments(oldPath);
  const oslug = os.at(-1) || '';
  if (!oslug) return null;
  let best = null;
  for (const c of candidates) {
    const cs = segments(c);
    const cslug = cs.at(-1) || '';
    if (!cslug) continue;
    let score = Math.max(dice(oslug, cslug), jaccard(oslug, cslug));
    if (cs.length > 1 && os.length > 1 && cs[0] === os[0]) score += 0.1;
    else if (cs.length !== os.length) score -= 0.1;
    if (!best || score > best.score) best = { path: c, score };
  }
  if (best && best.score >= 0.55) {
    return { path: best.path, confidence: best.score >= 0.8 ? 'high' : 'medium', score: Math.round(Math.min(best.score, 1) * 100) / 100 };
  }
  if (os.length > 1) {
    const parent = `/${os.slice(0, -1).join('/')}`;
    const section = candidates.find((c) => stripSlash(c) === parent);
    if (section) return { path: section, confidence: 'section', score: null };
  }
  return null;
}
