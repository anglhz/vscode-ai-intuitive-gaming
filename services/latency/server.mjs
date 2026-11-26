import { createLatencyServer } from './echo-server.mjs';

// PM2 imports this module through its own launcher. Start unconditionally;
// process.argv[1] belongs to PM2 there, rather than to this service file.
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
