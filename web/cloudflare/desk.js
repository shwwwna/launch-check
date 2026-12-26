// The front desk for scans on Cloudflare: takes requests, keeps the limits, runs one scan at a time and stores results in
// a Durable Object's storage. Plain logic, tested without Cloudflare.
import { HOUR, checkRequest, overLimit } from '../rules.js';

// The free plan's browser time, ten minutes a day, is what sets perDay.
export const LIMITS = {
  perHour: 4, // scans per visitor
  perDay: 20, // scans in all
  waiting: 8,
  tries: 2, // a scan is started again if Cloudflare restarts this object partway
  keepMs: 24 * HOUR,
};

const OURS = 'Something went wrong on our side. Try again in a few minutes.';
const TOMORROW = "The free scan has reached today's limit. Try again tomorrow.";
// 96 random bits in 16 characters: a result's link is the only thing protecting it.
const randomId = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(12)))).replaceAll('+', '-').replaceAll('/', '_');
const host = (url) => new URL(url).host;
const isOpen = (s) => s.view.state !== 'done' && s.view.state !== 'failed';

// storage: a Durable Object's storage. scan({ old, new }, onStep): runs one and gives { result, warn } or { error }.
export class Desk {
  constructor({ storage, scan, limits = {}, allow = [], now = Date.now, id = randomId, log = console.log }) {
    Object.assign(this, { storage, scan, limits: { ...LIMITS, ...limits }, allow, now, id, log, current: null });
  }

  async scans() {
    return [...(await this.storage.list({ prefix: 'scan:' })).values()].sort((a, b) => a.at - b.at);
  }

  save(scan) {
    return this.storage.put(`scan:${scan.id}`, scan);
  }

  async add(body, visitor) {
    const asked = checkRequest(body, this.allow);
    if (asked.error) return [400, asked];
    const { limits } = this;
    const now = this.now();
    const visits = `visits:${visitor}`;
    const day = `day:${new Date(now).toISOString().slice(0, 10)}`;
    const times = ((await this.storage.get(visits)) || []).filter((t) => now - t < HOUR);
    const over = overLimit(times, limits.perHour, now);
    if (over) return [429, { error: over }];
    const today = (await this.storage.get(day)) || 0;
    if (today >= limits.perDay) return [503, { error: TOMORROW }];
    if ((await this.scans()).filter(isOpen).length >= limits.waiting) return [503, { error: 'Too many scans are waiting right now. Try again in a few minutes.' }];

    const scan = { id: this.id(), old: asked.old, new: asked.new, at: now, tries: 0, view: { state: 'queued', old: host(asked.old), new: host(asked.new) } };
    await this.storage.put({ [visits]: [...times, now], [day]: today + 1, [`scan:${scan.id}`]: scan });
    await this.storage.setAlarm(now);
    return [202, { id: scan.id }];
  }

  async view(id) {
    const scan = await this.storage.get(`scan:${id}`);
    if (!scan || this.now() - scan.at > this.limits.keepMs) return [404, { error: 'This result has expired. Results are kept for a day.' }];
    if (!isOpen(scan)) return [200, scan.view];
    // Nothing should be able to lose the alarm. If something does, a visitor waiting here sets it again.
    if (!this.current && (await this.storage.getAlarm()) === null) await this.storage.setAlarm(this.now());
    if (this.current?.id === id) return [200, { ...scan.view, step: this.current.step, n: this.current.n }];
    if (scan.view.state !== 'queued') return [200, scan.view];
    return [200, { ...scan.view, ahead: (await this.scans()).filter((s) => isOpen(s) && s.at < scan.at).length }];
  }

  // Runs on an alarm: the oldest waiting scan, then clearing out. Sets the next alarm.
  async tick() {
    const scan = (await this.scans()).find(isOpen);
    if (scan) await this.run(scan);
    await this.tidy();
  }

  async run(scan) {
    const { old, new: fresh } = scan.view;
    const end = (view) => {
      scan.view = { ...view, old, new: fresh };
      return this.save(scan);
    };
    if (scan.tries >= this.limits.tries) {
      this.log('scan failed: it was interrupted too often');
      return end({ state: 'failed', error: OURS });
    }
    scan.tries++;
    await end({ state: 'running', step: 'live', n: 0 });
    this.current = { id: scan.id, step: 'live', n: 0 };
    const started = this.now();
    try {
      const said = await this.scan({ old: scan.old, new: scan.new }, (step, n = 0) => (this.current = { id: scan.id, step, n }));
      const took = `${Math.round((this.now() - started) / 1000)}s`;
      const line = said.error ? `scan refused in ${took}: ${said.error}` : `scan done in ${took}: ${said.result.blockers} blockers, ${said.result.later} later${said.warn ? `. Incomplete: ${said.warn}` : ''}`;
      this.log(line.replaceAll(old, '(current site)').replaceAll(fresh, '(new site)')); // the log doesn't keep who scanned what
      await end(said.error ? { state: 'failed', error: said.error } : { state: 'done', result: said.result });
    } catch (e) {
      this.log(`scan crashed: ${e.stack || e}`);
      if (scan.tries >= this.limits.tries) await end({ state: 'failed', error: OURS });
    } finally {
      this.current = null;
    }
  }

  async tidy() {
    const now = this.now();
    const old = [];
    for (const [key, times] of await this.storage.list({ prefix: 'visits:' })) if (now - times.at(-1) >= HOUR) old.push(key);
    const today = `day:${new Date(now).toISOString().slice(0, 10)}`;
    for (const key of (await this.storage.list({ prefix: 'day:' })).keys()) if (key !== today) old.push(key);
    const scans = await this.scans();
    const kept = scans.filter((s) => now - s.at <= this.limits.keepMs);
    for (const s of scans) if (!kept.includes(s)) old.push(`scan:${s.id}`);
    for (const key of old) await this.storage.delete(key);

    if (kept.some(isOpen)) return this.storage.setAlarm(now);
    // Nothing waiting: wake up once an hour at most, until the last record is gone.
    if ((await this.storage.list({ limit: 1 })).size) return this.storage.setAlarm(now + HOUR);
  }
}
