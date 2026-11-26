const RESPONSE_MARKER = 'intuitive-gaming-latency-v1';
const SAMPLE_COUNT = 10;

export function median(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// Requests go directly from the visitor to the game host. The first request
// warms up DNS/TLS; only the next ten responses contribute to the estimate.
export async function measureLatency({ endpoint, signal, onSample = () => {},
  fetchRequest = fetch, now = () => performance.now(),
  pause = () => new Promise(resolve => setTimeout(resolve, 150)) }) {
  const samples = [];
  for (let index = 0; index <= SAMPLE_COUNT; index++) {
    signal.throwIfAborted();
    const url = new URL(endpoint);
    url.searchParams.set('probe', crypto.randomUUID());
    const started = now();
    const response = await fetchRequest(url.href, {
      method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store',
      redirect: 'error', referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, AbortSignal.timeout(4000)])
    });
    if (!response.ok || (await response.text()).trim() !== RESPONSE_MARKER) {
      throw new Error('Unexpected latency endpoint response');
    }
    const duration = now() - started;
    signal.throwIfAborted();
    if (index > 0) {
      samples.push(duration);
      onSample([...samples]);
    }
    if (index < SAMPLE_COUNT) await pause();
  }
  return median(samples);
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
      status.textContent = `Median of ${SAMPLE_COUNT} requests`;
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
