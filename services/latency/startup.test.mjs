import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

// Reproduce PM2's import-based launcher with argv[1] pointing at the launcher.
// Factory-only tests cannot catch a service that silently skips its startup.
const reservation = net.createServer();
await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
const port = reservation.address().port;
await new Promise(resolve => reservation.close(resolve));
const source = `process.argv[1] = 'pm2-launcher.cjs'; await import(${JSON.stringify(new URL('./server.mjs', import.meta.url).href)});`;
const child = spawn(process.execPath, ['--input-type=module', '-e', source], {
  env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe']
});
let output = '', errors = '';
child.stderr.on('data', chunk => { errors += chunk; });
try {
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Service did not listen: ${errors}`)), 5000);
    child.once('error', reject);
    child.once('exit', code => {
      clearTimeout(timeout);
      reject(new Error(`Service exited before listening (${code}): ${errors}`));
    });
    child.stdout.on('data', chunk => {
      output += chunk;
      if (output.includes(`listening on 127.0.0.1:${port}`)) {
        clearTimeout(timeout);
        resolve();
      }
    });
  });
  const response = await fetch(`http://127.0.0.1:${port}/health`);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'intuitive-gaming-websocket-v1\n');
  console.log('Passed: importing the production entrypoint through a PM2-style launcher starts the HTTP/WebSocket listener.');
} finally {
  if (child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    await exited;
  }
}
