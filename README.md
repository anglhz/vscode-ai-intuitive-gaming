# Intuitive Gaming

Source for https://intuitive-gaming.com.

Edit the pages, styles and images in `public/`. Upload the contents of `public/` to the webhost document root, preserving `assets/` and `api/`. The Nginx/PHP handler is `public/api/forms.php`. The original Worker handler is in `worker/`.

Run checks with Node.js:

```sh
npm run build
npm test
node scripts/verify-seo.mjs
```

Tests mock webhook delivery; no Telegram messages are sent. These tests cover the Worker, not PHP. The webhost needs PHP 8 with cURL.

The homepage's **Test ping** button measures browser round-trip latency directly
to `https://ping.intuitive-gaming.com/latency`. It warms up the connection, then
shows the median of five requests, updating as each response arrives. This is an
HTTPS estimate; in-game UDP/ICMP latency can differ. It never substitutes website
or Cloudflare response times for the game host's latency.

One-time latency endpoint setup on the same server (`144.76.41.252`):

1. Add a DNS **A** record for `ping` pointing to `144.76.41.252`, with Cloudflare
   proxy **off / DNS only**. Do not change the main website's DNS records.
2. Add `ping.intuitive-gaming.com` as an HTTPS site in the hosting panel and issue
   a valid TLS certificate for it. It must accept direct visitor connections.
3. Insert the contents of `deploy/latency-location.conf` inside that hostname's
   HTTPS Nginx `server` block. Preserve the panel's other settings. Validate the
   configuration and reload using the hosting panel.
4. Check `curl -i https://ping.intuitive-gaming.com/latency`: expect HTTP 200,
   the body `intuitive-gaming-latency-v1`, `Access-Control-Allow-Origin: *`, and
   `Cache-Control: no-store, max-age=0`. Then test the homepage button.

Deploying `public/` alone does not create this hostname or Nginx endpoint. Until
that setup is complete the button reports that the test is unavailable. No
network probes run until a visitor clicks the button. Check the sampler with
`node scripts/verify-latency.mjs`; these tests mock requests and send no traffic
to the live server.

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
