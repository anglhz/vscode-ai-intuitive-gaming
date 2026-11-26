const SAMPLE_COUNT = 10;

export function median(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// Open one connection, discard its first echo, then time ten tiny messages.
// Connection/TLS setup and the pauses between samples are never timed.
export async function measureLatency({ endpoint, signal, onSample = () => {},
  createSocket = url => new WebSocket(url), now = () => performance.now(),
  intervalMs = 150, connectTimeoutMs = 5000, sampleTimeoutMs = 4000 }) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    let socket, timeout, nextSample, expected, started, finished = false;
    let replies = 0;
    const samples = [];

    function finish(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      clearTimeout(nextSample);
      signal.removeEventListener('abort', aborted);
      if (socket) {
        socket.removeEventListener('open', opened);
        socket.removeEventListener('message', message);
        socket.removeEventListener('error', failed);
        socket.removeEventListener('close', closed);
        try { socket.close(); } catch {}
      }
      if (error) reject(error);
      else resolve(median(samples));
    }
    function aborted() { finish(signal.reason); }
    function failed() { finish(new Error('WebSocket connection failed')); }
    function closed() { finish(new Error('Connection closed before the test finished')); }
    function sendProbe() {
      if (signal.aborted) { aborted(); return; }
      expected = 'ig-ping:' + crypto.randomUUID();
      timeout = setTimeout(() => finish(new Error('Latency probe timed out')), sampleTimeoutMs);
      started = now();
      try { socket.send(expected); } catch (error) { finish(error); }
    }
    function opened() {
      clearTimeout(timeout);
      sendProbe();
    }
    function message(event) {
      const duration = now() - started;
      if (!expected || event.data !== expected) {
        finish(new Error('Unexpected latency echo'));
        return;
      }
      clearTimeout(timeout);
      expected = null;
      if (replies++ > 0) {
        samples.push(duration);
        try { onSample([...samples]); } catch (error) { finish(error); return; }
      }
      if (finished) return;
      if (samples.length === SAMPLE_COUNT) { finish(); return; }
      nextSample = setTimeout(sendProbe, intervalMs);
    }

    signal.addEventListener('abort', aborted, { once: true });
    try {
      socket = createSocket(endpoint);
      socket.addEventListener('open', opened);
      socket.addEventListener('message', message);
      socket.addEventListener('error', failed);
      socket.addEventListener('close', closed);
      timeout = setTimeout(() => finish(new Error('WebSocket connection timed out')), connectTimeoutMs);
    } catch (error) { finish(error); }
  });
}

export function initLatencyTest(panel) {
  const button = panel.querySelector('.ping-button');
  const value = panel.querySelector('.ping-value');
  const status = panel.querySelector('.ping-status');
  const dots = [...panel.querySelectorAll('.ping-progress span')];
  let active = null;
  button.hidden = false;

  button.addEventListener('click', async () => {
    if (active) {
      active.abort();
      button.disabled = true;
      return;
    }
    const controller = new AbortController();
    active = controller;
    panel.dataset.state = 'testing';
    value.textContent = '—';
    dots.forEach(dot => dot.classList.remove('complete'));
    button.textContent = 'Stop test';
    status.textContent = 'Connecting…';
    try {
      const result = await measureLatency({
        endpoint: panel.dataset.endpoint, signal: controller.signal,
        onSample(samples) {
          value.textContent = Math.round(median(samples));
          const completedDots = Math.floor(samples.length / SAMPLE_COUNT * dots.length);
          dots.forEach((dot, index) => dot.classList.toggle('complete', index < completedDots));
          status.textContent = `Testing · ${samples.length} of ${SAMPLE_COUNT}`;
        }
      });
      value.textContent = Math.round(result);
      status.textContent = `Median of ${SAMPLE_COUNT} echoes`;
      panel.dataset.state = 'complete';
    } catch {
      value.textContent = '—';
      dots.forEach(dot => dot.classList.remove('complete'));
      status.textContent = controller.signal.aborted
        ? 'Test stopped. Try again when ready.'
        : 'Test unavailable. Please try again later.';
      panel.dataset.state = controller.signal.aborted ? 'idle' : 'error';
    } finally {
      active = null;
      button.disabled = false;
      button.textContent = 'Test again';
    }
  });

  // Background-tab scheduling can distort timings, so discard those tests.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) active?.abort();
  });
  window.addEventListener('pagehide', () => active?.abort());
}

if (typeof document !== 'undefined') {
  const panel = document.querySelector('#connection');
  if (panel) initLatencyTest(panel);
}
