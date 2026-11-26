import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';

const DEFAULT_ORIGINS = ['https://intuitive-gaming.com', 'https://www.intuitive-gaming.com'];
const PROBE = /^ig-ping:[a-f0-9-]{36}$/i;

export function createLatencyServer({ origins = DEFAULT_ORIGINS } = {}) {
  const allowedOrigins = new Set(origins);
  const server = http.createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Type', 'text/plain');
    if (request.method === 'GET' && request.url === '/health') {
      response.end('intuitive-gaming-websocket-v1\n');
    } else {
      response.writeHead(404);
      response.end('Not found\n');
    }
  });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 128, perMessageDeflate: false });
  server.maxConnections = 256;

  server.on('upgrade', (request, socket, head) => {
    const pathname = request.url?.split('?')[0];
    if (pathname !== '/latency-ws' || !allowedOrigins.has(request.headers.origin)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    if (sockets.clients.size >= 128) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    socket.setNoDelay(true);
    sockets.handleUpgrade(request, socket, head, connection => {
      sockets.emit('connection', connection);
    });
  });

  sockets.on('connection', connection => {
    let messages = 0;
    // A test uses eleven messages; bound both message count and connection life.
    const lifetime = setTimeout(() => connection.terminate(), 45000);
    lifetime.unref();
    connection.on('close', () => clearTimeout(lifetime));
    connection.on('error', () => {});
    connection.on('message', (data, isBinary) => {
      const text = data.toString();
      if (isBinary || !PROBE.test(text) || ++messages > 32) {
        connection.close(1008, 'Invalid latency probe');
        return;
      }
      // Echo immediately: no database, external request, or application work.
      connection.send(text);
    });
  });

  return { server, sockets };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3011);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  const origins = process.env.LATENCY_ALLOWED_ORIGINS?.split(',').map(value => value.trim()).filter(Boolean);
  const { server, sockets } = createLatencyServer({ origins });
  server.listen(port, '127.0.0.1', () => {
    console.log(`Latency WebSocket listening on 127.0.0.1:${port}`);
  });
  const stop = () => {
    for (const client of sockets.clients) client.terminate();
    sockets.close();
    server.close();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
