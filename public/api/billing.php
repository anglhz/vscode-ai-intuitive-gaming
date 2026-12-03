<?php
declare(strict_types=1);

// Shared by HTTP and CLI. Secrets live in a private file or the host environment.
if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    http_response_code(404);
    exit;
}

class BillingException extends RuntimeException {
    public int $httpStatus;
    public function __construct(string $message, int $httpStatus = 503) {
        parent::__construct($message);
        $this->httpStatus = $httpStatus;
    }
}
class BillingReconciliationRequired extends BillingException {}

const BILLING_ENV_NAMES = ['IG_BILLING_ENABLED', 'IG_STRIPE_MODE', 'IG_STRIPE_SECRET_KEY',
    'IG_STRIPE_PRICE_ID', 'IG_STRIPE_WEBHOOK_SECRET', 'IG_BILLING_STORAGE_DIR', 'IG_INVOICE_DUE_DAYS'];

function billing_private_environment(string $path, bool $required = false): array {
    if ($path === '') return []; // Explicit opt-out for environment-only deployments and tests.
    if (!preg_match('~^(?:[A-Za-z]:[\\\\/]|/)~', $path)) throw new BillingException('Billing configuration needs an absolute private path.');
    if (!file_exists($path) && !is_link($path)) {
        if ($required) throw new BillingException('Private billing configuration is unavailable.');
        return [];
    }
    $real = realpath($path);
    $public = realpath(dirname(__DIR__));
    $normalize = static fn(string $value): string => strtolower(str_replace('\\', '/', $value));
    if ($real === false || $public === false || !is_file($real) || is_link($path)
        || str_starts_with($normalize($real), $normalize($public) . '/')) {
        throw new BillingException('Billing configuration must be a private file outside the document root.');
    }
    if (PHP_OS_FAMILY !== 'Windows' && ((fileperms($real) & 0077) !== 0)) {
        throw new BillingException('Private billing configuration requires owner-only permissions (0600).');
    }
    $contents = @file_get_contents($real, false, null, 0, 16385);
    if ($contents === false || strlen($contents) > 16384) throw new BillingException('Private billing configuration is unreadable or too large.');
    $values = [];
    foreach (explode("\n", $contents) as $line) {
        $line = trim($line);
        if ($line === '' || str_starts_with($line, '#')) continue;
        if (!preg_match('/^([A-Z_]+)\s*=\s*(.*)$/D', $line, $match)
            || !in_array($match[1], BILLING_ENV_NAMES, true) || array_key_exists($match[1], $values)) {
            throw new BillingException('Private billing configuration contains an invalid or duplicate setting.');
        }
        $value = trim($match[2]);
        if ($value !== '' && ($value[0] === "'" || $value[0] === '"')) {
            if (strlen($value) < 2 || substr($value, -1) !== $value[0]) throw new BillingException('Private billing configuration contains an incomplete quoted value.');
            $value = substr($value, 1, -1);
        }
        if (preg_match('/[\x00-\x1f\x7f]/', $value)) throw new BillingException('Private billing configuration contains an invalid value.');
        $values[$match[1]] = $value; // Literal data: no shell execution, interpolation or putenv().
    }
    if (count($values) !== count(BILLING_ENV_NAMES) || !in_array($values['IG_BILLING_ENABLED'] ?? '', ['0', '1'], true)) {
        throw new BillingException('Private billing configuration must include all seven settings.');
    }
    return $values;
}

function billing_config(): array {
    // This default matches the established CloudPanel site user. Other hosts can override it.
    $path = getenv('IG_BILLING_CONFIG_FILE');
    $values = billing_private_environment($path === false ? '/home/intuitive-gaming/.config/intuitive-gaming/billing.env' : $path, $path !== false && $path !== '');
    $read = static function (string $name, string $default = '') use ($values): string {
        if (array_key_exists($name, $values)) return $values[$name];
        $value = getenv($name);
        return $value === false || $value === '' ? $default : $value;
    };
    return [
        'enabled' => $read('IG_BILLING_ENABLED') === '1',
        'mode' => $read('IG_STRIPE_MODE', 'test'),
        'key' => $read('IG_STRIPE_SECRET_KEY'),
        'price' => $read('IG_STRIPE_PRICE_ID'),
        'webhook_secret' => $read('IG_STRIPE_WEBHOOK_SECRET'),
        'storage' => $read('IG_BILLING_STORAGE_DIR'),
        'due_days' => (int)$read('IG_INVOICE_DUE_DAYS', '7'),
    ];
}

function billing_validate_config(array $config): void {
    if (!in_array($config['mode'], ['test', 'live'], true)
        || !preg_match('/^(rk|sk)_' . $config['mode'] . '_[a-zA-Z0-9_]+$/D', $config['key'])
        || !preg_match('/^price_[a-zA-Z0-9]+$/D', $config['price'])
        || !str_starts_with($config['webhook_secret'], 'whsec_')
        || $config['due_days'] < 1 || $config['due_days'] > 30
        || $config['storage'] === '') {
        throw new BillingException('Automatic billing is not configured.');
    }
}

function billing_countries(): array {
    static $countries;
    if ($countries === null) {
        $countries = json_decode((string)file_get_contents(dirname(__DIR__) . '/countries.json'), true, 512, JSON_THROW_ON_ERROR);
    }
    return $countries;
}

function billing_payment_status(array $invoice): string {
    return ['paid' => 'paid', 'open' => 'awaiting_payment', 'draft' => 'invoice_pending',
        'void' => 'void', 'uncollectible' => 'uncollectible'][$invoice['status']] ?? 'invoice_pending';
}

final class BillingStore {
    private string $root;
    public function __construct(string $directory, string $mode) {
        if (!in_array($mode, ['test', 'live'], true)) throw new BillingException('Invalid billing environment.');
        if (!preg_match('~^(?:[A-Za-z]:[\\\\/]|/)~', $directory)) throw new BillingException('Billing storage must be an absolute private path.');
        if (!is_dir($directory) && !mkdir($directory, 0700, true) && !is_dir($directory)) throw new BillingException('Billing storage is unavailable.');
        $real = realpath($directory);
        $public = realpath(dirname(__DIR__));
        $normalize = static fn(string $path): string => strtolower(str_replace('\\', '/', $path));
        if ($real === false || $public === false || $normalize($real) === $normalize($public)
            || str_starts_with($normalize($real) . '/', $normalize($public) . '/')) {
            throw new BillingException('Billing storage must be outside the public document root.');
        }
        $this->root = $real . '/' . $mode;
        foreach (['', '/orders', '/locks', '/events', '/subscriptions'] as $suffix) {
            $path = $this->root . $suffix;
            if (!is_dir($path) && !mkdir($path, 0700, true) && !is_dir($path)) throw new BillingException('Billing storage is unavailable.');
            if (is_link($path)) throw new BillingException('Billing storage directories cannot be symlinks.');
        }
    }
    public function path(string $kind, string $id): string {
        return $this->root . '/' . $kind . '/' . hash('sha256', $id) . '.json';
    }
    public function read(string $path): ?array {
        if (!is_file($path)) return null;
        $value = json_decode((string)file_get_contents($path), true, 512, JSON_THROW_ON_ERROR);
        if (!is_array($value)) throw new BillingException('Invalid billing record.');
        return $value;
    }
    public function write(string $path, array $value): void {
        $temp = tempnam(dirname($path), '.write-');
        if ($temp === false) throw new BillingException('Cannot save billing record.');
        try {
            chmod($temp, 0600);
            $file = fopen($temp, 'wb');
            if ($file === false) throw new BillingException('Cannot save billing record.');
            try {
                $bytes = json_encode($value, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
                if (fwrite($file, $bytes) !== strlen($bytes) || !fflush($file)) throw new BillingException('Cannot save billing record.');
                if (function_exists('fsync') && !fsync($file)) throw new BillingException('Cannot sync billing record.');
            } finally { fclose($file); }
            if (!rename($temp, $path)) throw new BillingException('Cannot save billing record.');
        } finally { if (is_file($temp)) unlink($temp); }
    }
    public function lock(string $name, callable $work, bool $nonblocking = false) {
        $file = fopen($this->root . '/locks/' . hash('sha256', $name) . '.lock', 'c');
        if ($file === false) throw new BillingException('Cannot lock billing record.');
        try {
            if (!flock($file, LOCK_EX | ($nonblocking ? LOCK_NB : 0))) return null;
            try { return $work(); } finally { flock($file, LOCK_UN); }
        } finally { fclose($file); }
    }
    public function files(string $kind): array { return glob($this->root . '/' . $kind . '/*.json') ?: []; }
    public function order(string $id): ?array { return $this->read($this->path('orders', $id)); }
    public function save(array $order): void { $this->write($this->path('orders', $order['id']), $order); }

    public function enqueue(array $payload, array $config, string $ip, ?int $now = null): array {
        $now ??= time();
        return $this->lock('enqueue', function () use ($payload, $config, $ip, $now): array {
            $stable = $payload;
            unset($stable['submitted_at']);
            ksort($stable);
            $fingerprint = hash('sha256', json_encode($stable, JSON_THROW_ON_ERROR));
            $existing = $this->order($payload['submission_id']);
            if ($existing !== null) {
                if (!hash_equals($existing['fingerprint'], $fingerprint)) throw new BillingException('This order reference already belongs to different details. Reload the page for a new order.', 409);
                return $existing;
            }
            $ipHash = hash_hmac('sha256', $ip, $config['key']);
            $emailHash = hash('sha256', strtolower($payload['email']));
            $ipCount = 0;
            $emailCount = 0;
            foreach ($this->files('orders') as $path) {
                $previous = $this->read($path);
                if (($previous['created_at'] ?? 0) < $now - 3600) continue;
                if (($previous['ip_hash'] ?? '') === $ipHash) $ipCount++;
                if (($previous['email_hash'] ?? '') === $emailHash) $emailCount++;
            }
            if ($ipCount >= 30 || $emailCount >= 5) throw new BillingException('Too many order requests. Please try again later or contact support.', 429);
            $order = ['id' => $payload['submission_id'], 'fingerprint' => $fingerprint,
                'created_at' => $now, 'ip_hash' => $ipHash, 'email_hash' => $emailHash,
                'payload' => $payload, 'price' => $config['price'], 'due_days' => $config['due_days'],
                'billing_state' => 'queued', 'notification_sent' => false, 'attempts' => 0,
                'next_attempt_at' => $now, 'requests' => [], 'invoices' => []];
            $this->save($order);
            return $order;
        });
    }
}

// The optional transport is used by tests. Production URLs and TLS checks are fixed here.
function billing_transport(string $method, string $url, array $headers, string $body): array {
    if (!function_exists('curl_init')) throw new BillingException('PHP cURL is required.');
    $curl = curl_init($url);
    curl_setopt_array($curl, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_HTTPHEADER => $headers,
        CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 15,
        CURLOPT_SSL_VERIFYPEER => true, CURLOPT_SSL_VERIFYHOST => 2]);
    if ($method !== 'GET') curl_setopt($curl, CURLOPT_POSTFIELDS, $body);
    $response = curl_exec($curl);
    $status = (int)curl_getinfo($curl, CURLINFO_HTTP_CODE);
    curl_close($curl);
    if ($response === false) throw new BillingException('Network request could not be confirmed.');
    return ['status' => $status, 'body' => $response];
}

final class StripeOrderWorker {
    private BillingStore $store;
    private array $config;
    private $transport;
    private array $checkedPrices = [];
    public function __construct(BillingStore $store, array $config, ?callable $transport = null) {
        billing_validate_config($config);
        $this->store = $store;
        $this->config = $config;
        $this->transport = $transport ?? 'billing_transport';
    }
    public function api(string $method, string $path, array $parameters = [], ?string $key = null): array {
        if (!preg_match('~^/(?:prices|customers|subscriptions|invoices)(?:/[a-zA-Z0-9_]+)*(?:\?[a-zA-Z0-9_=&%\[\]]+)?$~D', $path)) throw new BillingException('Invalid Stripe API path.');
        $headers = ['Authorization: Bearer ' . $this->config['key'], 'Stripe-Version: 2026-11-18.endive', 'Content-Type: application/x-www-form-urlencoded'];
        if ($key !== null) $headers[] = 'Idempotency-Key: ' . $key;
        $result = ($this->transport)($method, 'https://api.stripe.com/v1' . $path, $headers, http_build_query($parameters));
        if ($result['status'] < 200 || $result['status'] >= 300) {
            // Never expose Stripe's response body: it may contain customer details or secrets.
            throw new BillingException('Stripe request failed (HTTP ' . $result['status'] . ').');
        }
        $object = json_decode($result['body'], true, 512, JSON_THROW_ON_ERROR);
        if (!is_array($object) || ($object['livemode'] ?? null) !== ($this->config['mode'] === 'live')) throw new BillingException('Stripe environment did not match billing configuration.');
        return $object;
    }
    public function checkPrice(string $id): void {
        if (isset($this->checkedPrices[$id])) return;
        $price = $this->api('GET', '/prices/' . $id);
        if (($price['active'] ?? false) !== true || ($price['currency'] ?? '') !== 'eur'
            || ($price['unit_amount'] ?? null) !== 30 || ($price['billing_scheme'] ?? '') !== 'per_unit'
            || ($price['recurring']['interval'] ?? '') !== 'month'
            || ($price['recurring']['interval_count'] ?? null) !== 1
            || ($price['recurring']['usage_type'] ?? '') !== 'licensed'
            || !empty($price['transform_quantity'])) throw new BillingException('The configured price must be EUR 0.30 per slot per month.');
        $this->checkedPrices[$id] = true;
    }
    private function post(array &$order, string $step, string $path, array $parameters): array {
        $fingerprint = hash('sha256', json_encode([$path, $parameters], JSON_THROW_ON_ERROR));
        if (!isset($order['requests'][$step])) {
            $order['requests'][$step] = ['key' => 'ig-' . hash('sha256', $this->config['mode'] . ':' . $order['id'] . ':' . $step),
                'first_attempt_at' => time(), 'fingerprint' => $fingerprint];
            $this->store->save($order); // Save the key before the external side effect.
        }
        $request = $order['requests'][$step];
        if (!hash_equals($request['fingerprint'], $fingerprint) || time() - $request['first_attempt_at'] >= 23 * 3600) {
            throw new BillingReconciliationRequired('A previous Stripe operation needs reconciliation before retrying.');
        }
        return $this->api('POST', $path, $parameters, $request['key']);
    }
    private function notification(array &$order): void {
        if ($order['notification_sent']) return;
        $response = ($this->transport)('POST', 'https://n8n.fertekz.com/webhook/contact-forms',
            ['Content-Type: application/json', 'X-Submission-Id: ' . $order['id']],
            json_encode($order['payload'], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR));
        if ($response['status'] < 200 || $response['status'] >= 300) throw new BillingException('Order notification could not be confirmed.');
        $order['notification_sent'] = true;
        $this->store->save($order);
    }
    private function bill(array &$order): void {
        if (in_array($order['billing_state'], ['invoice_sent', 'manual_review'], true)) return;
        $p = $order['payload'];
        $this->checkPrice($order['price']);
        if (empty($order['customer_id'])) {
            $parameters = ['name' => $p['company'] ?: $p['name'], 'email' => $p['email'],
                'preferred_locales' => ['en'], 'address' => ['line1' => $p['address'], 'city' => $p['city'], 'postal_code' => $p['postal_code'], 'country' => $p['country_code']],
                'metadata' => ['order_reference' => $order['id'], 'website' => 'Intuitive-Gaming.com', 'contact_name' => $p['name']]];
            if ($p['phone'] !== '') $parameters['phone'] = $p['phone'];
            $customer = $this->post($order, 'customer', '/customers', $parameters);
            $order['customer_id'] = $customer['id'];
            $this->store->save($order);
        }
        if (empty($order['subscription_id'])) {
            $subscription = $this->post($order, 'subscription', '/subscriptions', [
                'customer' => $order['customer_id'], 'items' => [['price' => $order['price'], 'quantity' => $p['slots']]],
                'collection_method' => 'send_invoice', 'days_until_due' => $order['due_days'],
                'automatic_tax' => ['enabled' => 'false'],
                'metadata' => ['order_reference' => $order['id'], 'website' => 'Intuitive-Gaming.com', 'game_id' => $p['game_id']],
                'invoice_settings' => ['description' => $p['game'] . ' hosting - ' . $p['slots'] . ' player slots. Order: ' . $order['id'],
                    'footer' => 'For hosting support or to cancel your server subscription, email contact@intuitive-gaming.com.'],
                'expand' => ['latest_invoice']]);
            $order['subscription_id'] = $subscription['id'];
            $invoice = $subscription['latest_invoice'];
            $order['invoice_id'] = is_array($invoice) ? $invoice['id'] : $invoice;
            $order['subscription_status'] = $subscription['status'];
            $this->store->save($order);
        }
        $this->store->write($this->store->path('subscriptions', $order['subscription_id']), ['order_id' => $order['id']]);
        $invoice = $this->api('GET', '/invoices/' . $order['invoice_id']);
        $invoiceSubscription = $invoice['parent']['subscription_details']['subscription'] ?? $invoice['subscription'] ?? null;
        if ($invoiceSubscription !== $order['subscription_id'] || $invoice['customer'] !== $order['customer_id']
            || $invoice['currency'] !== 'eur' || $invoice['total'] !== $p['slots'] * 30
            || $invoice['collection_method'] !== 'send_invoice') throw new BillingReconciliationRequired('The initial invoice needs inspection in Stripe.');
        if ($invoice['status'] === 'open' && empty($order['requests']['finalize'])) {
            // Stripe may already have finalized/emailed it during an extended outage.
            throw new BillingReconciliationRequired('The invoice was finalized outside this worker. Check delivery in Stripe before resending.');
        }
        if ($invoice['status'] === 'draft') {
            // Finalize immediately rather than making the customer wait for Stripe's draft grace period.
            $invoice = $this->post($order, 'finalize', '/invoices/' . $order['invoice_id'] . '/finalize', ['auto_advance' => 'false']);
        }
        if ($invoice['status'] === 'open') $invoice = $this->post($order, 'send', '/invoices/' . $order['invoice_id'] . '/send', []);
        elseif ($invoice['status'] !== 'paid') throw new BillingReconciliationRequired('The initial invoice cannot be sent in its current state.');
        if (!in_array($invoice['status'], ['open', 'paid'], true)) throw new BillingReconciliationRequired('Stripe did not confirm an open or paid invoice.');
        $order['billing_state'] = 'invoice_sent';
        $order['invoice_sent_at'] = time();
        $order['invoice_url'] = $invoice['hosted_invoice_url'] ?? null;
        $order['payment_status'] = billing_payment_status($invoice);
        $this->store->save($order);
    }
    public function run(int $limit = 10): array {
        return $this->store->lock('worker', function () use ($limit): array {
            $report = ['processed' => 0, 'pending' => 0, 'manual_review' => 0];
            foreach ($this->store->files('orders') as $path) {
                $order = $this->store->read($path);
                if ($order['billing_state'] === 'manual_review') {
                    $report['manual_review']++;
                    if ($order['notification_sent']) continue;
                }
                if ($order['billing_state'] === 'invoice_sent' && $order['notification_sent']) continue;
                if ($order['next_attempt_at'] > time()) { $report['pending']++; continue; }
                if ($report['processed'] >= $limit) { $report['pending']++; continue; }
                $this->store->lock('order:' . $order['id'], function () use ($path, &$report): void {
                    $order = $this->store->read($path);
                    $wasManualReview = $order['billing_state'] === 'manual_review';
                    $errors = [];
                    $order['attempts']++;
                    try { $this->notification($order); } catch (Throwable $e) { $errors[] = 'Notification delivery needs retry.'; }
                    try { $this->bill($order); }
                    catch (BillingReconciliationRequired $e) { $order['billing_state'] = 'manual_review'; $order['review_reason'] = $e->getMessage(); $errors[] = $e->getMessage(); }
                    catch (Throwable $e) { $errors[] = 'Stripe billing needs retry.'; }
                    $order['last_error'] = implode(' ', $errors);
                    $order['next_attempt_at'] = time() + min(3600, 60 * (2 ** min($order['attempts'] - 1, 6)));
                    $this->store->save($order);
                    if ($errors) error_log('Billing order ' . $order['id'] . ': ' . $order['last_error']);
                    $report['processed']++;
                    if ($order['billing_state'] === 'manual_review' && !$wasManualReview) $report['manual_review']++;
                    if ($errors) $report['pending']++;
                }, true);
            }
            $this->processEvents();
            $report['pending_events'] = 0;
            foreach ($this->store->files('events') as $path) if (empty($this->store->read($path)['processed_at'])) $report['pending_events']++;
            return $report;
        }, true) ?? ['worker_already_running' => true];
    }
    public function processEvents(): void {
        foreach ($this->store->files('events') as $path) {
            $event = $this->store->read($path);
            if (!empty($event['processed_at'])) continue;
            $this->store->lock('order:' . $event['order_id'], function () use ($path, $event): void {
                $order = $this->store->order($event['order_id']);
                if (!$order || empty($order['subscription_id'])) return;
                try {
                    if (str_starts_with($event['type'], 'invoice.')) {
                        $object = $this->api('GET', '/invoices/' . $event['object_id']);
                        $subscription = $object['parent']['subscription_details']['subscription'] ?? $object['subscription'] ?? null;
                        if ($subscription !== $order['subscription_id']) throw new BillingException('Invoice subscription mismatch.');
                        $order['invoices'][$object['id']] = ['status' => $object['status'], 'amount_paid' => $object['amount_paid'], 'currency' => $object['currency'], 'created' => $object['created']];
                        if ($object['created'] >= ($order['latest_invoice_created'] ?? 0)) {
                            $order['latest_invoice_created'] = $object['created'];
                            $order['latest_invoice_id'] = $object['id'];
                            $order['payment_status'] = billing_payment_status($object);
                            $order['invoice_finalization_failed'] = $object['status'] === 'draft' && $event['type'] === 'invoice.finalization_failed';
                        }
                    } else {
                        $object = $this->api('GET', '/subscriptions/' . $order['subscription_id']);
                        $order['subscription_status'] = $object['status'];
                        $order['cancel_at_period_end'] = $object['cancel_at_period_end'];
                    }
                    // Fetch current Stripe state so delayed/reordered events cannot restore stale status.
                    $this->store->save($order);
                    $event['processed_at'] = time();
                    $this->store->write($path, $event);
                } catch (Throwable $e) { error_log('Billing event ' . $event['id'] . ' needs retry.'); }
            }, true);
        }
    }
}

function billing_accept_event(BillingStore $store, array $config, string $body, string $signature, ?int $now = null): bool {
    $now ??= time();
    $timestamp = null;
    $signatures = [];
    foreach (explode(',', $signature) as $part) {
        [$name, $value] = array_pad(explode('=', trim($part), 2), 2, '');
        if ($name === 't' && ctype_digit($value)) $timestamp = (int)$value;
        if ($name === 'v1') $signatures[] = $value;
    }
    if ($timestamp === null || abs($now - $timestamp) > 300) throw new BillingException('Invalid Stripe signature.', 400);
    $expected = hash_hmac('sha256', $timestamp . '.' . $body, $config['webhook_secret']);
    $valid = false;
    foreach ($signatures as $candidate) if (hash_equals($expected, $candidate)) $valid = true;
    if (!$valid) throw new BillingException('Invalid Stripe signature.', 400);
    $event = json_decode($body, true);
    if (!is_array($event) || json_last_error() !== JSON_ERROR_NONE) throw new BillingException('Invalid Stripe event.', 400);
    if (($event['livemode'] ?? null) !== ($config['mode'] === 'live')) throw new BillingException('Stripe event environment mismatch.', 400);
    if (!in_array($event['type'] ?? '', ['invoice.finalized', 'invoice.finalization_failed', 'invoice.paid', 'invoice.payment_failed',
        'invoice.voided', 'invoice.marked_uncollectible', 'customer.subscription.updated', 'customer.subscription.deleted'], true)) return false;
    $object = $event['data']['object'] ?? [];
    if (!preg_match('/^evt_[a-zA-Z0-9]+$/D', $event['id'] ?? '') || !preg_match('/^(in|sub)_[a-zA-Z0-9]+$/D', $object['id'] ?? '')) throw new BillingException('Invalid Stripe event.', 400);
    $subscription = str_starts_with($event['type'], 'invoice.')
        ? ($object['parent']['subscription_details']['subscription'] ?? $object['subscription'] ?? '') : $object['id'];
    if (!is_string($subscription) || !preg_match('/^sub_[a-zA-Z0-9]+$/D', $subscription)) return false;
    $index = $store->read($store->path('subscriptions', $subscription));
    $id = $index['order_id'] ?? null;
    if ($id === null) {
        // Explicit fallback for events racing the subscription-create response/index write.
        $meta = str_starts_with($event['type'], 'invoice.') ? ($object['parent']['subscription_details']['metadata'] ?? []) : ($object['metadata'] ?? []);
        if (($meta['website'] ?? '') !== 'Intuitive-Gaming.com') return false;
        $id = $meta['order_reference'] ?? '';
        if (!$store->order($id)) return false;
    }
    return $store->lock('event:' . $event['id'], function () use ($store, $event, $id, $object): bool {
        $path = $store->path('events', $event['id']);
        if ($store->read($path) !== null) return true;
        $store->write($path, ['id' => $event['id'], 'type' => $event['type'], 'order_id' => $id, 'object_id' => $object['id'], 'received_at' => time()]);
        return true;
    });
}
