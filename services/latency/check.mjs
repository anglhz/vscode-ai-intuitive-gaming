import WebSocket from 'ws';
import { measureLatency } from '../../public/latency.js';

const endpoint = process.argv[2] || 'wss://ping.intuitive-gaming.com/latency-ws';
try {
  await measureLatency({ endpoint, signal: new AbortController().signal, intervalMs: 0,
    createSocket: url => {
      const socket = new WebSocket(url, { origin: 'https://intuitive-gaming.com' });
      socket.on('error', () => {});
      return socket;
    }
  });
  // Only a visitor's browser can measure that visitor's connection.
  // This is a deployment check; do not print server-to-itself latency.
  console.log(`Verified ten WebSocket echoes through ${endpoint}`);
} catch (error) {
  console.error(`WebSocket endpoint check failed: ${error.message}`);
  process.exitCode = 1;
}
