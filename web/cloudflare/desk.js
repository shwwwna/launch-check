// The front desk for scans on Cloudflare. The scanner is a container that sleeps when it's idle and forgets everything,
// so requests, limits and results live here, in a Durable Object's storage. Plain logic, tested without Cloudflare.
import { HOUR, checkRequest, overLimit } from '../rules.js';

const DAY = 24 * HOUR;
export const LIMITS = {
  perHour: 6, // scans per visitor
  perDay: 100, // scans in all, which caps the bill
  waiting: 12, // the scanner runs two and queues ten
  keepMs: DAY,
  startMs: 3 * 60_000, // how long the scanner may take to wake up
  giveUpMs: 25 * 60_000, // a full queue of slow sites takes about fifteen minutes
  tickMs: 1500,
};

const OURS = 'Something went wrong on our side. Try again in a few minutes.';
// 96 random bits in 16 characters: a result's link is the only thing protecting it.
const randomId = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(12)))).replaceAll('+', '-').replaceAll('/', '_');
const host = (url) => new URL(url).host;
const isOpen = (s) => s.view.state !== 'done' && s.view.state !== 'failed';

// storage: a Durable Object's storage. scanner: { ready(), running(), post(body), get(id) }, the last two giving { status, body }.
export class Desk {
  constructor({ storage, scanner, limits = {}, now = Date.now, id = randomId, log = console.log }) {
    Object.assign(this, { storage, scanner, limits: { ...LIMITS, ...limits }, now, id, log });
  }

  async scans() {
    return [...(await this.storage.list({ prefix: 'scan:' })).values()].sort((a, b) => a.at - b.at);
  }

  save(scan) {
    return this.storage.put(`scan:${scan.id}`, scan);
  }

  async add(body, visitor) {
    const asked = checkRequest(body);
    if (asked.error) return [400, asked];
    const { limits } = this;
    const now = this.now();
    const visits = `visits:${visitor}`;
    const day = `day:${new Date(now).toISOString().slice(0, 10)}`;
    const times = ((await this.storage.get(visits)) || []).filter((t) => now - t < HOUR);
    const over = overLimit(times, limits.perHour, now);
    if (over) return [429, { error: over }];
    const today = (await this.storage.get(day)) || 0;
    if (today >= limits.perDay) return [503, { error: "The free scan has reached today's limit. Try again tomorrow." }];
    const open = (await this.scans()).filter(isOpen);
    if (open.length >= limits.waiting) return [503, { error: 'Too many scans are waiting right now. Try again in a few minutes.' }];

    const scan = { id: this.id(), old: asked.old, new: asked.new, at: now, ref: null, tries: 0, view: { state: 'queued', old: host(asked.old), new: host(asked.new), ahead: open.length } };
    await this.storage.put({ [visits]: [...times, now], [day]: today + 1, [`scan:${scan.id}`]: scan });
    await this.storage.setAlarm(now);
    return [202, { id: scan.id }];
  }

  async view(id) {
    const scan = await this.storage.get(`scan:${id}`);
    if (!scan || this.now() - scan.at > this.limits.keepMs) return [404, { error: 'This result has expired. Results are kept for a day.' }];
    return [200, scan.view];
  }

  // Runs on an alarm: hands new scans to the scanner, copies back where each one is, and clears out old records.
  async tick() {
    const open = (await this.scans()).filter(isOpen);
    if (open.length) {
      // Waking the scanner can take a while. If it slept or restarted, the scans it had are lost.
      const slept = !this.scanner.running();
      let up = true;
      try {
        await this.scanner.ready();
      } catch (e) {
        up = false;
        this.log(`scanner not ready: ${e.message || e}`);
      }
      for (const scan of open) {
        try {
          await this.step(scan, { up, slept });
        } catch (e) {
          this.log(`scan step failed: ${e.message || e}`);
        }
      }
    }
    await this.tidy();
  }

  async step(scan, { up, slept }) {
    const { limits } = this;
    const age = this.now() - scan.at;
    const fail = (error, why) => {
      this.log(`scan failed: ${why}`);
      scan.view = { state: 'failed', old: scan.view.old, new: scan.view.new, error };
      return this.save(scan);
    };
    if (age > limits.giveUpMs) return fail('The scan took too long, so it was stopped. Try again later.', 'gave up');
    if (scan.ref && slept) scan.ref = null;
    if (!up) return age > limits.startMs ? fail(OURS, 'the scanner did not start') : this.save(scan);

    if (!scan.ref) {
      if (scan.tries >= 2) return fail(OURS, 'the scanner stopped twice');
      const { status, body } = await this.scanner.post({ old: scan.old, new: scan.new });
      if (status === 503) return this.save(scan); // its queue is full, so ask again on the next tick
      if (status !== 202) return fail(status === 400 ? body.error : OURS, `the scanner answered ${status}`);
      scan.ref = body.id;
      scan.tries++;
      await this.save(scan);
    }

    const { status, body } = await this.scanner.get(scan.ref);
    if (status === 200) scan.view = body;
    else if (status === 404) scan.ref = null; // it restarted: hand the scan over again
    else throw new Error(`the scanner answered ${status}`);
    return this.save(scan);
  }

  async tidy() {
    const { limits } = this;
    const now = this.now();
    const old = [];
    for (const [key, times] of await this.storage.list({ prefix: 'visits:' })) if (now - times.at(-1) >= HOUR) old.push(key);
    const today = `day:${new Date(now).toISOString().slice(0, 10)}`;
    for (const key of (await this.storage.list({ prefix: 'day:' })).keys()) if (key !== today) old.push(key);
    const scans = await this.scans();
    const kept = scans.filter((s) => now - s.at <= limits.keepMs);
    for (const s of scans) if (!kept.includes(s)) old.push(`scan:${s.id}`);
    for (const key of old) await this.storage.delete(key);

    if (kept.some(isOpen)) return this.storage.setAlarm(now + limits.tickMs);
    // Nothing running: wake up once an hour at most, until the last record is gone.
    if (kept.length || (await this.storage.list({ limit: 1 })).size) return this.storage.setAlarm(now + HOUR);
  }
}
