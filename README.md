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
