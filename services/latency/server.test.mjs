import assert from 'node:assert/strict';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createLatencyServer } from './echo-server.mjs';
import { measureLatency } from '../../public/latency.js';

const origin = 'https://intuitive-gaming.com';
const { server, sockets } = createLatencyServer();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const address = `127.0.0.1:${server.address().port}`;
const endpoint = `ws://${address}/latency-ws`;
function client(url = endpoint, options = {}) {
  const connection = new WebSocket(url, { origin, ...options });
  connection.on('error', () => {});
  return connection;
}
async function connected() {
  const connection = client();
  await once(connection, 'open');
  return connection;
}
try {
  const health = await fetch(`http://${address}/health`);
  assert.equal(await health.text(), 'intuitive-gaming-websocket-v1\n');
  assert.equal((await fetch(`http://${address}/other`)).status, 404);

  let connections = 0, samples = 0;
  const result = await measureLatency({ endpoint, signal: new AbortController().signal,
    intervalMs: 0, onSample: () => samples++,
    createSocket: url => { connections++; return client(url); }
  });
  assert.equal(connections, 1);
  assert.equal(samples, 10);
  assert.ok(Number.isFinite(result) && result >= 0);

  for (const options of [{ url: endpoint, origin: 'https://other.example' },
    { url: `ws://${address}/wrong-path`, origin }]) {
    await assert.rejects(once(client(options.url, { origin: options.origin }), 'open'), /403/);
  }

  for (const [payload, code] of [['unexpected message', 1008],
    [Buffer.from('ig-ping:' + crypto.randomUUID()), 1008], ['x'.repeat(129), 1009]]) {
    const connection = await connected();
    const closed = new Promise(resolve => connection.once('close', resolve));
    connection.send(payload);
    assert.equal(await closed, code);
  }

  const limited = await connected();
  const closed = new Promise(resolve => limited.once('close', resolve));
  for (let index = 0; index < 33; index++) limited.send('ig-ping:' + crypto.randomUUID());
  assert.equal(await closed, 1008);
  console.log('Passed: real loopback WebSocket handshake and ten-echo client, health route, origin/path rejection, binary/invalid/oversized messages, and message limit.');
} finally {
  for (const connection of sockets.clients) connection.terminate();
  await Promise.all([
    new Promise(resolve => sockets.close(resolve)),
    new Promise(resolve => server.close(resolve))
  ]);
}
