# Intuitive Gaming

Source for https://intuitive-gaming.com.

Edit the pages, styles and images in `public/`. Upload the contents of `public/` to the webhost document root, preserving `assets/` and `api/`. The Nginx/PHP handler is `public/api/forms.php`. The original Worker handler is in `worker/`.

Run checks with Node.js and PHP 8.0+ CLI (set `PHP_BIN` if needed):

```sh
npm run build
npm test
node scripts/verify-seo.mjs
```

Tests cover the Worker and production PHP billing endpoint, using mocked Stripe/n8n delivery and a local PHP server. No real emails or Telegram messages are sent. The webhost and billing cron worker need PHP 8.0+ with cURL.

For [automatic monthly Stripe invoicing](docs/stripe-invoicing.md), the existing
PHP form saves a private order and a cron worker creates the Stripe customer,
monthly subscription and emailed invoice. n8n remains notification-only. This is
disabled until private Stripe credentials, durable storage, the signed webhook
and cron are configured on the existing webhost. The Worker preview retains
manual invoicing. GitHub push alone does not activate or deploy billing.
The PHP website and worker read the same private
`/home/intuitive-gaming/.config/intuitive-gaming/billing.env` file; PHP-FPM pool
edits and administrator SSH access are not required for this setup.

The homepage's **Test ping** button opens one WebSocket connection directly to
`wss://ping.intuitive-gaming.com/latency-ws`. It excludes connection/TLS setup
and a warm-up echo, then shows the median of ten small echoed messages, updating
as each reply arrives. This measures browser-to-server WebSocket round-trip time;
in-game UDP/ICMP measurements can differ. No probes run until a visitor clicks.

The small Node.js service is in `services/latency/`, outside `public/`. It binds
only to `127.0.0.1:3011`; Nginx terminates HTTPS and forwards WebSocket traffic.
It immediately echoes bounded text messages, allows the production website
origins, and limits message size, message count, and connection lifetime. It has
one pinned dependency (`ws`) and requires Node.js 20 or newer. The PHP forms and
the main website's Nginx configuration need no changes.

One-time WebSocket setup on the same server (`144.76.41.252`):

1. Keep the existing DNS **A** record `ping` -> `144.76.41.252`, Cloudflare proxy
   **off / DNS only**, and the existing `ping.intuitive-gaming.com` HTTPS site
   and valid TLS certificate. New installations must create these first.
2. Commit and push the prepared source changes from the development machine.
   On the webhost, as the `intuitive-gaming` SSH user, install and start the
   service using the site's Node.js environment:

   ```sh
   cd ~/htdocs/vscode-ai-intuitive-gaming
   git pull --ff-only
   npm ci --omit=dev --ignore-scripts --prefix services/latency
   npm install --global pm2
   pm2 start services/latency/server.mjs --name intuitive-latency --time --max-memory-restart 100M
   pm2 save
   curl http://127.0.0.1:3011/health
   ```

   Expect `intuitive-gaming-websocket-v1`. If PM2 is already installed, reuse it.
   To restore the service after a reboot, run `pm2 startup` as this SSH user and
   have a server administrator run the exact privileged command PM2 prints,
   then run `pm2 save` again. Use `pm2 status` to check its state and
   `pm2 logs intuitive-latency --lines 30 --nostream` to inspect startup errors.
   Verify `/health` even when PM2 reports `online`: process status alone does
   not establish that the listener has started. `server.mjs` starts the service
   when imported by PM2; the reusable factory lives in `echo-server.mjs`.

3. In CloudPanel, edit the Vhost for **ping.intuitive-gaming.com**. Add the
   contents of `deploy/latency-websocket-location.conf` inside the existing HTTPS
   `server` block whose `server_name` is `ping.intuitive-gaming.com`. Keep its
   certificate and the old `/latency` HTTP location. Save through the panel so
   it validates and reloads Nginx. Port 3011 is only for the local proxy; no
   public firewall port needs opening.
4. Before deploying the updated homepage, verify the public WebSocket route:

   ```sh
   node services/latency/check.mjs
   ```

   Expect `Verified ten WebSocket echoes through wss://ping.intuitive-gaming.com/latency-ws`.
   This checks the route from the server; it does not measure visitor latency.
5. Copy the updated website into the established live document root:

   ```sh
   rsync -av public/ ~/htdocs/www.intuitive-gaming.com/
   ```

   Refresh the homepage and click **Test ping**. The final label is
   `Median of 10 echoes`. The script URL is versioned to bypass older cached JS.

For later service updates, pull, run `npm ci --omit=dev --ignore-scripts --prefix
services/latency`, then `pm2 restart intuitive-latency`. The existing Nginx config
and certificate remain in place. `deploy/latency-location.conf` retains the old
HTTP endpoint for rollback; it is no longer used by the updated button.

Checks for this feature:

```sh
node scripts/verify-latency.mjs
npm ci --ignore-scripts --prefix services/latency
npm test --prefix services/latency
```

The browser sampler tests mock sockets. The service integration tests use only
local loopback connections and verify the real handshake, echoes, and limits.
The startup regression test launches the production entrypoint through an
importing wrapper, matching PM2's startup behavior, and checks `/health`.

Pull updates before editing:

```sh
git pull --ff-only
```

After reviewing your changes:

```sh
git add .
git commit -m "Update website"
git push
```

VS Code Source Control also supports commit, push and pull. Enable Git: Autofetch to refresh remote status automatically. Fetch does not overwrite local edits.

GitHub push does not update the live webhost. Automatic deployment needs a separate hosting connection. `deploy/nginx-vhost.conf` is the previous hosting-panel template, whose placeholders must be expanded by that panel. Keep the working server configuration unless changes are needed.
