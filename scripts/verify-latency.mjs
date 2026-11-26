import assert from 'node:assert/strict';
import { measureLatency, median, initLatencyTest } from '../public/latency.js';

assert.equal(median([80, 30, 50, 20, 40]), 40);
assert.equal(median([20, 10]), 15);
const endpoint = 'wss://ping.intuitive-gaming.com/latency-ws';
const durations = [32, 40, 36, 60, 34, 38, 42, 30, 44, 50];
let clock = 0;

class MockSocket extends EventTarget {
  constructor({ neverOpen = false, faultAt = 0, fault = 'error', sent = () => {} } = {}) {
    super();
    this.count = 0;
    this.closed = false;
    this.sent = sent;
    this.faultAt = faultAt;
    this.fault = fault;
    if (!neverOpen) queueMicrotask(() => {
      if (this.closed) return;
      clock += 900;
      this.dispatchEvent(new Event('open'));
    });
  }
  send(value) {
    assert.match(value, /^ig-ping:[a-f0-9-]{36}$/i);
    this.sent(value, ++this.count);
    queueMicrotask(() => {
      if (this.closed) return;
      if (this.count === this.faultAt) {
        if (this.fault === 'timeout') return;
        if (this.fault === 'mismatch') {
          this.dispatchEvent(Object.assign(new Event('message'), { data: 'incorrect echo' }));
        } else this.dispatchEvent(new Event(this.fault));
        return;
      }
      clock += this.count === 1 ? 800 : durations[(this.count - 2) % durations.length];
      this.dispatchEvent(Object.assign(new Event('message'), { data: value }));
    });
  }
  close() { this.closed = true; }
}

const controller = new AbortController();
const messages = [], updates = [];
let connections = 0, socket;
const result = await measureLatency({ endpoint, signal: controller.signal,
  now: () => clock, intervalMs: 0,
  onSample: values => updates.push(values),
  createSocket: url => {
    assert.equal(url, endpoint);
    connections++;
    return socket = new MockSocket({ sent: value => messages.push(value) });
  }
});
assert.equal(connections, 1, 'All probes must share one connection');
assert.equal(result, 39, 'Connection setup and warm-up must not inflate the median');
assert.equal(messages.length, 11);
assert.equal(new Set(messages).size, 11, 'Correlate every echo to a unique probe');
assert.deepEqual(updates.map(values => values.length), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
assert.deepEqual(updates.at(-1), durations);
assert.equal(socket.closed, true, 'Release the connection when finished');

for (const fault of ['mismatch', 'error', 'close', 'timeout']) {
  let samples = 0;
  await assert.rejects(measureLatency({ endpoint, signal: controller.signal,
    intervalMs: 0, sampleTimeoutMs: 15,
    createSocket: () => socket = new MockSocket({ faultAt: 3, fault }),
    onSample: () => samples++
  }));
  assert.equal(samples, 1, 'Failed probes must not become valid readings');
  assert.equal(socket.closed, true);
}
await assert.rejects(measureLatency({ endpoint, signal: controller.signal,
  connectTimeoutMs: 15, createSocket: () => socket = new MockSocket({ neverOpen: true })
}));
assert.equal(socket.closed, true);
const aborted = new AbortController();
aborted.abort();
await assert.rejects(measureLatency({ endpoint, signal: aborted.signal,
  createSocket: () => assert.fail('Cancelled tests must not open connections')
}), { name: 'AbortError' });
const midRun = new AbortController();
await assert.rejects(measureLatency({ endpoint, signal: midRun.signal, intervalMs: 0,
  createSocket: () => socket = new MockSocket(), onSample: () => midRun.abort()
}), { name: 'AbortError' });
assert.equal(socket.count, 2, 'Aborting after one measured echo must stop new probes');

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
const originalWebSocket = globalThis.WebSocket;
try {
  initLatencyTest(panel);
  assert.equal(elements['.ping-button'].hidden, false);
  globalThis.WebSocket = class extends MockSocket {
    constructor() { super({ sent: (value, count) => {
      if (count === 7) assert.equal(completed.size, 2, 'Progress must not fill after five echoes');
    } }); }
  };
  await click();
  assert.equal(panel.dataset.state, 'complete');
  assert.equal(completed.size, 5);
  assert.equal(elements['.ping-status'].textContent, 'Median of 10 echoes');

  globalThis.WebSocket = class extends MockSocket {
    constructor() { super({ faultAt: 3 }); }
  };
  await click();
  assert.equal(panel.dataset.state, 'error');
  assert.equal(elements['.ping-value'].textContent, '—');
  assert.equal(completed.size, 0);
  assert.match(elements['.ping-status'].textContent, /unavailable/);
  assert.equal(elements['.ping-button'].disabled, false);

  let opened = 0;
  globalThis.WebSocket = class extends MockSocket {
    constructor() { super({ neverOpen: true }); opened++; }
  };
  const running = click();
  await click();
  await running;
  assert.equal(opened, 1, 'Rapid clicks must not open overlapping tests');
  assert.equal(panel.dataset.state, 'idle');
  assert.equal(elements['.ping-button'].disabled, false);
  assert.match(elements['.ping-status'].textContent, /stopped/);
} finally {
  if (originalWebSocket === undefined) delete globalThis.WebSocket;
  else globalThis.WebSocket = originalWebSocket;
  delete globalThis.document;
  delete globalThis.window;
}
console.log('Passed: persistent socket, warm-up exclusion, ten echoes, median, progress, wrong echoes, network errors, timeouts, cancellation, and UI recovery. No live probes sent.');
