import assert from 'node:assert/strict';
import { measureLatency, median, initLatencyTest } from '../public/latency.js';

assert.equal(median([80, 30, 50, 20, 40]), 40);
assert.equal(median([20, 10]), 15);

const marker = 'intuitive-gaming-latency-v1\n';
const endpoint = 'https://ping.intuitive-gaming.com/latency';
const controller = new AbortController();
const requests = [], updates = [];
// The 900 ms warm-up is excluded from ten variable samples (median: 39 ms).
const durations = [32, 40, 36, 60, 34, 38, 42, 30, 44, 50];
const times = [0, 900, ...durations.flatMap((duration, index) => {
  const started = 1000 + index * 100;
  return [started, started + duration];
})];
const result = await measureLatency({ endpoint, signal: controller.signal,
  now: () => times.shift(), pause: async () => {},
  onSample: values => updates.push(values),
  fetchRequest: async (url, options) => {
    requests.push(url);
    assert.equal(new URL(url).origin, 'https://ping.intuitive-gaming.com');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    return new Response(marker);
  }
});
assert.equal(result, 39, 'Connection warm-up must not inflate the median');
assert.equal(requests.length, 11);
assert.equal(new Set(requests).size, 11, 'Each request must bypass cached URLs');
assert.deepEqual(updates.map(values => values.length), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
assert.deepEqual(updates.at(-1), durations);

for (const badResponse of [() => new Response('Gateway error', { status: 502 }),
  () => new Response('<html>Hosting default page</html>')]) {
  let sampleCount = 0;
  await assert.rejects(measureLatency({ endpoint, signal: controller.signal,
    fetchRequest: async () => badResponse(), onSample: () => sampleCount++
  }));
  assert.equal(sampleCount, 0, 'An error page must never become a ping reading');
}

await assert.rejects(measureLatency({ endpoint, signal: controller.signal,
  fetchRequest: async () => { throw new TypeError('Network/CORS error'); }
}));
const aborted = new AbortController();
aborted.abort();
await assert.rejects(measureLatency({ endpoint, signal: aborted.signal,
  fetchRequest: async () => assert.fail('Cancelled tests must not make requests')
}), { name: 'AbortError' });

// Check that the UI clears partial results after a failure, and that rapid
// clicks cancel an active run instead of starting overlapping request loops.
const elements = Object.fromEntries(['.ping-button', '.ping-value', '.ping-status']
  .map(selector => [selector, { textContent: '', hidden: true, disabled: false }]));
let click;
elements['.ping-button'].addEventListener = (event, callback) => { click = callback; };
const completed = new Set();
const dots = Array.from({ length: 5 }, (_, index) => ({ classList: {
  remove: () => completed.delete(index),
  toggle: (name, enabled) => enabled ? completed.add(index) : completed.delete(index)
} }));
const panel = { dataset: { endpoint },
  querySelector: selector => elements[selector], querySelectorAll: () => dots };
globalThis.document = { addEventListener() {} };
globalThis.window = { addEventListener() {} };
const originalFetch = globalThis.fetch;
try {
  initLatencyTest(panel);
  assert.equal(elements['.ping-button'].hidden, false);
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 7) assert.equal(completed.size, 2, 'Progress must not be full after five samples');
    return new Response(marker);
  };
  await click();
  assert.equal(calls, 11);
  assert.equal(panel.dataset.state, 'complete');
  assert.equal(completed.size, 5);
  assert.equal(elements['.ping-status'].textContent, 'Median of 10 requests');

  calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 3) throw new TypeError('Offline after first sample');
    return new Response(marker);
  };
  await click();
  assert.equal(panel.dataset.state, 'error');
  assert.equal(elements['.ping-value'].textContent, '—');
  assert.equal(completed.size, 0);
  assert.match(elements['.ping-status'].textContent, /unavailable/);
  assert.equal(elements['.ping-button'].disabled, false);

  calls = 0;
  globalThis.fetch = (url, options) => new Promise((resolve, reject) => {
    calls++;
    options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
  });
  const running = click();
  await click();
  await running;
  assert.equal(calls, 1);
  assert.equal(panel.dataset.state, 'idle');
  assert.equal(elements['.ping-button'].disabled, false);
  assert.match(elements['.ping-status'].textContent, /stopped/);
} finally {
  globalThis.fetch = originalFetch;
  delete globalThis.document;
  delete globalThis.window;
}
console.log('Passed: warm-up exclusion, live sample updates, median, cache bypass, HTTP/content/network errors, cancellation, and UI recovery. No live probes sent.');
