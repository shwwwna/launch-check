// Reads pages for a scan. Cloudflare's free plan gives each call 50 requests and 128 MB of memory, and one scan needs far
// more requests than that. So a scan hands its addresses, a few at a time, to PageReader objects that send back facts.
import { createFollow } from '../../src/http.js';

export const PER_CALL = 4; // addresses in one call
export const PER_CALL_REQUESTS = 48; // one address can take several: redirects, and a second try after an error
const AGAIN = 'AGAIN';

// Inside a PageReader: follow every address in jobs, staying under the limit. The ones that didn't fit say AGAIN.
export async function readPages(jobs, { send = fetch, ...options } = {}) {
  let left = PER_CALL_REQUESTS;
  const follow = createFollow({
    timeout: 12_000,
    maxBody: 1_500_000,
    ...options,
    send: async (url, init) => {
      if (left <= 0) throw Object.assign(new Error('no requests left in this call'), { code: AGAIN });
      left--;
      return send(url, init);
    },
  });
  return Promise.all(jobs.map(({ url, ...how }) => follow(url, how)));
}

// Inside the scan: a `follow` for createFetcher that groups addresses into calls. call(lane, jobs) reaches a PageReader.
export function groupedFollow(call, { lanes = 2, maxCalls = 900 } = {}) {
  const idle = [...Array(lanes).keys()];
  const waiting = [];
  const state = { calls: 0, full: false, stopped: null };
  let due = false;

  const stop = (error) => {
    state.stopped ||= error;
    for (const w of waiting.splice(0)) w.reject(state.stopped);
  };

  async function send(lane, batch) {
    try {
      const jobs = batch.map((w) => w.job);
      state.calls++;
      const answers = await call(lane, jobs).catch(() => {
        // The object may have been moved or restarted: once more, then it's a real failure.
        state.calls++;
        return call(lane, jobs);
      });
      batch.forEach((w, i) => {
        if (answers[i].error !== AGAIN) return w.resolve(answers[i]);
        if (w.alone) return w.reject(new Error(`too many requests for one address: ${w.job.url}`));
        waiting.unshift({ ...w, alone: true });
      });
    } catch (e) {
      for (const w of batch) w.reject(e);
    }
    idle.push(lane);
    later();
  }

  function pump() {
    due = false;
    while (idle.length && waiting.length) {
      if (state.calls >= maxCalls) {
        state.full = true;
        return stop(new Error('this scan has used all its calls'));
      }
      const batch = [waiting.shift()];
      while (!batch[0].alone && batch.length < PER_CALL && waiting.length && !waiting[0].alone) batch.push(waiting.shift());
      send(idle.shift(), batch);
    }
  }

  // Waits a moment, so addresses asked for together go together.
  function later() {
    if (due) return;
    due = true;
    setTimeout(pump, 0);
  }

  const follow = (url, how) =>
    new Promise((resolve, reject) => {
      if (state.stopped) return reject(state.stopped);
      waiting.push({ job: { url, ...how }, resolve, reject });
      later();
    });
  return { follow, state, stop };
}
