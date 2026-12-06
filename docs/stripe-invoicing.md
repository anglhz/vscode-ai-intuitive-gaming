# Automatic monthly Stripe invoices

After activation, a website order creates a Stripe customer using the submitted
name/company, email, phone and billing address. It creates a monthly subscription
at **EUR 0.30 per player slot**, finalizes the first invoice and asks Stripe to
email its payment link. **32 slots = EUR 9.60 per month**, due within seven days.
Stripe generates future monthly invoices until the subscription is canceled.
The customer pays each invoice; this flow does not automatically charge a card.

n8n stays as the existing Telegram notification flow. It needs no Stripe key or
workflow changes. Invoice delivery and notification delivery retry independently.
Server installation remains manual, after confirming the first invoice is paid.

**The source is prepared, but automatic invoicing is disabled by default.**
It needs the private hosting setup below. The Stripe connection in ChatGPT is
for this conversation; it does not give the running website an API credential.
Do not paste keys into chat, Git, frontend JavaScript or the Nginx vhost editor.

## 1. Prepare Stripe in the sandbox

1. Select the **Intuitive - Gaming-sandlåda** sandbox. Keep testing separate
   from the live account used by your other website.
2. The sandbox already contains the monthly EUR 0.30 price:
   `price_1UiJrmDOlGS7scpUrG5QwpH5`. The price must be active, EUR, per unit,
   licensed, recurring every month. Quantity is the number of player slots.
3. In **Developers / Utvecklare → API keys / API-nycklar**, create a **restricted
   key** for this website. Grant read access to Prices and write access to
   Customers, Subscriptions and Invoices (including finalization and sending).
   Use no other permissions unless Stripe indicates a required dependency.
   The sandbox key starts with `rk_test_`; a publishable `pk_` key cannot do this.
   Save it privately on the host. A server secret key is supported, but a
   restricted key is preferred.
4. Configure business identity, invoice branding and the payment methods
   customers should see on Stripe's hosted invoice page. The code leaves
   payment method selection to Stripe Dashboard settings.

Tax collection is off, as requested. This implementation does not determine
whether the business has a registration or tax collection obligation. If that
changes, update the billing configuration, pricing and order consent together.

## 2. Install the code on the existing webhost

The automatic path runs on the existing **PHP webhost**. It is not implemented
in the original Worker preview, which continues to use manual invoice requests.
The Worker build excludes PHP source files from its public assets.

1. Pull the reviewed changes into the existing checkout at
   `/home/intuitive-gaming/htdocs/vscode-ai-intuitive-gaming`.
2. Deploy the contents of `public/` to the established live document root,
   preserving its `api/`, `assets/` and `countries.json`. PHP 8.0+ and cURL are
   required in both PHP-FPM and the CLI used by cron. Keep `display_errors` off
   on the public site. The code uses Stripe API version `2026-11-18.endive`.
3. Keep the existing `/api/forms` Nginx proxy route. It must forward GET query
   strings as well as POST requests, bypass caching, and overwrite `X-Real-IP`
   with the actual client IP. The existing template already does this.
4. Add [stripe-webhook-location.conf](../deploy/stripe-webhook-location.conf)
   inside the **existing public HTTPS server block** for `intuitive-gaming.com`.
   Save through CloudPanel to validate/reload Nginx. Preserve the working vhost;
   do not replace it with the older complete template.
5. The public `.php` URLs should remain blocked by Nginx. Only the clean
   `/api/forms` and `/api/stripe-webhook` routes expose handlers. Port 8080 and
   PHP-FPM must remain private to the host. `billing.php` also refuses direct
   execution. Never use the repository root as the public document root.

## 3. Add the webhook endpoint and private configuration

The sandbox endpoint has already been created and verified through the connected
Stripe account: `we_1Uifj1DOlGS7scpUvWwp7muX` (eight events, API version
`2026-11-18.endive`). Select this existing destination in the sandbox rather than
creating a second one. The private configuration and worker price check have
passed on the webhost, and the site-user cron entry is installed. On 2026-12-03,
a metadata-only update to the existing sandbox test subscription produced event
`evt_1UigK7DOlGS7scpUiS9DLn1W`; Stripe confirmed successful webhook delivery.
The public handler also correctly rejected an unsigned request. This verifies
the deployed signing secret. A website test order for 21 slots subsequently
created a EUR 6.30 subscription invoice (`in_1UigPKDOlGS7scpUO8TnpaGb`), and
Stripe recorded the worker's automatic `invoice.sent` request as event
`evt_1UigPMDOlGS7scpUfT0KYeRk`. Sandbox sending is therefore verified at the API
level. A paid invoice event and actual live email delivery still need testing.

For a new environment (including live mode), use Stripe **Workbench / Developers
→ Webhooks** to add a snapshot event destination with the following configuration:

```text
https://intuitive-gaming.com/api/stripe-webhook
```

Use API version `2026-11-18.endive` and subscribe to:

- `invoice.paid`
- `invoice.payment_failed`
- `invoice.finalized`
- `invoice.finalization_failed`
- `invoice.voided`
- `invoice.marked_uncollectible`
- `customer.subscription.updated`
- `customer.subscription.deleted`

Copy that endpoint's signing secret (`whsec_…`) privately. It is different from
the API key and different in sandbox and live mode. Events are signature checked
against the raw body with a five-minute timestamp tolerance and saved before
acknowledgement. Duplicate events are ignored. The worker fetches current Stripe
state so delayed events cannot overwrite a newer payment or cancellation state.
Invoices belonging to the other website are ignored.

Create private directories **outside both the checkout and live document root**,
owned by the same site user that runs PHP-FPM and cron. Suggested locations:

```text
/home/intuitive-gaming/.config/intuitive-gaming/
/home/intuitive-gaming/.local/share/intuitive-billing/
/home/intuitive-gaming/.local/state/intuitive-gaming/
```

Use directory permissions `0700`. Copy
[billing.env.example](../deploy/billing.env.example) to
`/home/intuitive-gaming/.config/intuitive-gaming/billing.env`, set its permissions
to `0600`, and replace the key/signing-secret placeholders privately. Keep
`IG_BILLING_ENABLED=0` until the configuration and cron are ready.

The website and CLI worker now read this **same private file directly** at:

```text
/home/intuitive-gaming/.config/intuitive-gaming/billing.env
```

No PHP-FPM pool edits, root SSH access or `sudo` commands are needed for this
method. The CloudPanel site user can maintain the file. Deploy the updated
`public/api/billing.php` and `public/api/forms.php` before using this setup.
PHP-FPM and cron must run as that site user so they can read its `0600` file.

Include all seven settings from the example. Values can be unquoted or enclosed
in single/double quotes; comments belong on their own `#` lines. The file is read
as literal data. It does not execute shell commands, expand variables or accept
duplicate/unknown settings. Both web requests and the worker pick up edits on
their next run. Keep the file outside the public directory and use permissions
`0600`. Invalid files make ordering unavailable instead of using other settings.

The private file takes precedence over environment variables. If the default
file is absent, existing environment-only deployments still work. Other hosts
can select a different absolute private file with `IG_BILLING_CONFIG_FILE`, or
set that variable to an empty string to use only process environment variables.
An explicitly selected file must exist. Do not put secret values in CloudPanel's
PHP INI settings or the Nginx editor; the private file is sufficient.

After deploying the updated PHP files, verify direct file loading in SSH
without sourcing it into the shell:

```sh
/usr/bin/php -r '
try {
    require "/home/intuitive-gaming/htdocs/www.intuitive-gaming.com/api/billing.php";
    $config = billing_config();
    billing_validate_config($config);
    $store = new BillingStore($config["storage"], $config["mode"]);
    $worker = new StripeOrderWorker($store, $config);
    $worker->checkPrice($config["price"]);
    echo "Verified: ".$config["mode"]." mode, EUR 0.30/slot/month.\n";
} catch (Throwable $e) {
    fwrite(STDERR, "Billing check failed: ".$e->getMessage()."\n");
    exit(1);
}
'
```

With `IG_BILLING_ENABLED=0`, this checks credentials, storage and pricing while
ordering remains in manual mode. It creates no customer, subscription or invoice.

| Setting | Meaning |
| --- | --- |
| `IG_BILLING_ENABLED` | `1` enables new automatic orders and queue processing; otherwise the form uses manual requests. |
| `IG_STRIPE_MODE` | `test` or `live`; separates private records and checks key/API/event environment. |
| `IG_STRIPE_SECRET_KEY` | Private restricted server API key for the selected environment. |
| `IG_STRIPE_PRICE_ID` | Matching recurring EUR 0.30 monthly price. |
| `IG_STRIPE_WEBHOOK_SECRET` | Signing secret for this endpoint and environment. |
| `IG_BILLING_STORAGE_DIR` | Absolute private local directory, outside the document root, writable by PHP-FPM and cron. |
| `IG_INVOICE_DUE_DAYS` | Payment terms, 1–30 days; default 7. |

The ledger contains customer details and Stripe references. Keep private backups
and protect them like billing records. Completed references must be retained for
duplicate protection. The file queue is designed for this single webhost with
local disk and filesystem locks; multiple web nodes need shared durable storage.

## 4. Start and test the worker

Copy [run-billing.sh](../deploy/run-billing.sh) to
`/home/intuitive-gaming/.config/intuitive-gaming/run-billing.sh` and make it
executable (`0700`). Confirm its PHP executable and checkout paths match this
host. The script runs as the site's PHP-FPM user and reads the private env file.

Check the configured Stripe price before accepting automatic orders:

```sh
/home/intuitive-gaming/.config/intuitive-gaming/run-billing.sh --check
```

Expect `Billing configuration verified: test, EUR 0.30/slot/month, 7 days to pay.`
This verifies API access, price and storage, not real email delivery. If it fails,
check PHP cURL, private values, permissions and Stripe's request logs. Keys and
upstream response bodies are deliberately excluded from application logs.

Add this cron job for the same site user (adjust paths if different):

```cron
* * * * * /home/intuitive-gaming/.config/intuitive-gaming/run-billing.sh >> /home/intuitive-gaming/.local/state/intuitive-gaming/billing.log 2>&1
```

After the updated PHP files and worker are deployed and cron is ready, set
`IG_BILLING_ENABLED=1` in the **one private billing.env file**. Then:

1. Open `/api/forms?configuration=1`. It should show `automatic_monthly`,
   `due_days: 7` and `environment: test`. It never exposes credentials.
2. Reload the order page. It should show the sandbox notice, monthly billing
   terms and the consent checkbox with the exact selected monthly amount.
3. Submit a fictional sandbox order. The form should show **Order received**
   and a reference. A `202` response means the order is safely queued, not that
   email has already been delivered. The cron worker normally runs within a minute.
4. Match that reference in Telegram and Stripe. Verify the customer email,
   address, English language, game/slot description, quantity, EUR total,
   subscription billing method **Send invoice**, seven-day terms and a finalized
   first invoice. Use Stripe's invoice payment link for a sandbox payment.
5. Verify the webhook delivery returns HTTP 200 and, after the next cron run,
   the private order record shows the payment. Check a renewal with Stripe test
   clocks or a preview invoice. A new month must remain unpaid until paid itself.
6. Retry an identical submission with the same reference: it must reuse the
   saved order instead of creating another subscription. A reference with
   changed details is rejected. Test cancellation on a disposable sandbox order.

**Stripe does not send normal invoice emails from a sandbox.** A successful
`send` API call there verifies the request flow, not inbox delivery. Use Stripe's
Dashboard email preview/test facilities where available, then verify delivery to
an address you control during a controlled live test before opening live orders.

## 5. Activate live invoicing

The website code, Nginx route and cron job stay in place. Sandbox records remain
in the sandbox; do not copy test customers, invoices or subscriptions into live
mode. The connected ChatGPT Stripe account currently exposes only the sandbox,
so create the live resources in your intended live Stripe Dashboard account.

1. Complete Stripe account activation and review your business/invoice details.
2. In the intended live account, create an active **EUR 0.30 monthly recurring
   price** and a restricted **live** API key. Sandbox price IDs cannot be used live.
   The intended live price supplied on 2026-12-06 is
   `price_1UhpewDAcYuANKcgE8fqcWNU`. It still needs verification with the live
   key using `--check` before activation; the ChatGPT connection cannot verify it.
3. Add the same webhook URL in **live mode**, with the eight events listed in
   section 3 and API version `2026-11-18.endive`. Copy its own signing secret
   privately; the sandbox signing secret will not verify live events.
4. In Stripe **Settings → Billing → Subscriptions and emails**, enable
   **Send finalized invoices to customers**. This is required for automatically
   emailed monthly renewals. Review reminders, unpaid-subscription handling and
   cancellation settings. These Dashboard settings can also affect your other
   site's invoices in the same Stripe account.
5. Finish a sandbox payment using Stripe's test payment details, then verify the
   `invoice.paid` event and the private order record before switching modes.
6. Temporarily set `IG_BILLING_ENABLED=0` in the private file and save. This
   disables automatic new-order processing while preparing the live values.
   Back up the private sandbox configuration with owner-only permissions:

   ```sh
   cp -p ~/.config/intuitive-gaming/billing.env ~/.config/intuitive-gaming/billing.sandbox.env
   nano ~/.config/intuitive-gaming/billing.env
   ```

   Replace the mode, key, price and webhook secret together. Keep the enabled
   flag at `0` while checking. Edit the values privately on the host:

   ```sh
   IG_BILLING_ENABLED=0
   IG_STRIPE_MODE=live
   IG_STRIPE_SECRET_KEY='REPLACE_WITH_RESTRICTED_LIVE_KEY'
   IG_STRIPE_PRICE_ID=price_1UhpewDAcYuANKcgE8fqcWNU
   IG_STRIPE_WEBHOOK_SECRET='REPLACE_WITH_LIVE_ENDPOINT_SIGNING_SECRET'
   IG_BILLING_STORAGE_DIR=/home/intuitive-gaming/.local/share/intuitive-billing
   IG_INVOICE_DUE_DAYS=7
   ```

   Run:

   ```sh
   ~/.config/intuitive-gaming/run-billing.sh --check
   ```

   Expect `Billing configuration verified: live, EUR 0.30/slot/month, 7 days to pay.`
   This checks access and pricing; it does not create an invoice or charge anyone.
7. Set `IG_BILLING_ENABLED=1`, save, and confirm the public configuration endpoint
   shows `automatic_monthly` and `environment: live`. Verify the first genuine
   order's invoice email and payment webhook before provisioning. Payment tests
   use sandbox test details; do not make artificial live card payments to test.
   If checking live email delivery with an invoice to an address you control,
   void any invoice that does not represent a genuine sale and cancel the
   corresponding subscription so it does not keep renewing.
8. After the live switch is verified, disable the old sandbox webhook destination
   for this URL so future sandbox events are not sent to the live handler. Keep
   the mode-specific private ledgers. Existing Stripe subscriptions continue
   independently of the website's enabled flag; cancel any disposable test
   subscriptions in their own sandbox when finished.

Review Stripe's Billing/Invoicing pricing before launch. This integration keeps
automatic Stripe Tax collection off, as previously requested.

The first invoice is finalized with automatic advancement off and explicitly
sent once by this worker. Automatic reminders for that first invoice are off;
you can send a reminder in Stripe if needed. Later subscription invoices use
Stripe's automatic advancement and the Dashboard email/reminder settings.

## English invoices and Swedish payments

Each website order gets its own Stripe customer with `preferred_locales: ['en']`.
The invoice description and support/cancellation footer are in English. Existing
customers from your Swedish website are not edited. Your Dashboard interface
language does not control these customer preferences.

## Operating and recovering orders

- Check the private cron log and monitor worker failures. Exit `0` means no
  outstanding work (or a worker already holds the lock); exit `1` means pending
  retries or a configuration failure; exit `2` means an order needs manual review.
  The JSON summary includes pending orders/events and manual-review counts.
- The worker retries independently with backoff. A failed Telegram notification
  does not prevent invoicing; its retry does not create another subscription.
  Notification delivery remains at-least-once, so n8n may receive the same
  `X-Submission-Id` again after an uncertain network response.
- Stripe writes use a saved, stable idempotency key before the API request.
  Uncertain writes older than 23 hours stop for manual reconciliation because
  Stripe can expire idempotency records after 24 hours. An initial invoice that
  Stripe finalized outside the worker also stops for inspection before resending.
- For `manual_review`, search Stripe by the saved order reference and check
  the private record's `review_reason`, request logs, customer/subscription/invoice
  IDs and delivery history. Repair
  the private record only after reconciling the existing Stripe objects; take a
  backup and stop cron while doing this. Never delete/requeue an uncertain order
  or blindly reset its state: that can create a second subscription.
- A paid invoice is the payment confirmation. A successful form response or
  a subscription with status `active` is not proof of payment for `send_invoice`.
  Each new finalized renewal resets the current payment state to awaiting payment;
  an earlier month's payment does not pay the new month. Monitor invoice
  finalization failures and delivery failures in Stripe as well as the cron log.
- Handle cancellation requests in the Stripe subscription Dashboard before the
  next renewal. Canceling a subscription does not automatically void an invoice
  already issued; review any open invoice separately. Provisioning, suspension,
  refunds and customer support remain manual.
- To stop new automatic orders, set `IG_BILLING_ENABLED=0` in the private file.
  Existing Stripe subscriptions continue renewing until you cancel/pause them
  in Stripe. Keep the signed webhook endpoint configured to receive updates;
  queued events wait until the worker is re-enabled.

## Local checks

Use Node.js and PHP 8.0+ CLI. Set `PHP_BIN` if PHP is not on PATH. The test runner
also recognizes a locally installed `.tools/php/php.exe` on Windows.

```sh
npm run build
npm test
node scripts/verify-seo.mjs
```

Billing tests use mocked Stripe/n8n responses and a local PHP HTTP server. They
cover pricing, contact/address mapping, recurring consent, duplicate handling,
timeouts, independent retries, stale operations, rate limits, webhook signatures,
renewal payments and cancellation. They send no real emails or Telegram messages.
They do not replace a sandbox integration test using the host's actual key or a
controlled live email-delivery test.

## Stripe references

- [Subscription invoices](https://docs.stripe.com/billing/invoices/subscription)
- [Customer email settings](https://docs.stripe.com/invoicing/send-email)
- [Automatic invoice advancement](https://docs.stripe.com/invoicing/integration/automatic-advancement-collection)
- [Webhook signatures](https://docs.stripe.com/webhooks/signature)
- [Restricted API keys](https://docs.stripe.com/keys#manage-restricted-api-keys)
- [Customer preferred languages](https://docs.stripe.com/invoicing/customize#customer-preferred-languages)
