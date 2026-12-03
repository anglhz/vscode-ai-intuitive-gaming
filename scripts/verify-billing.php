<?php
declare(strict_types=1);
require dirname(__DIR__) . '/public/api/billing.php';

function expect(bool $condition, string $message): void { if (!$condition) throw new RuntimeException($message); }
function rejects(callable $work, int $status): void {
    try { $work(); } catch (BillingException $e) { expect($e->httpStatus === $status, 'Unexpected error status.'); return; }
    throw new RuntimeException('Expected operation to be rejected.');
}
function payload(string $id): array {
    return ['submission_id' => $id, 'submitted_at' => gmdate('c'), 'type' => 'order_form', 'website' => 'Intuitive-Gaming.com',
        'name' => 'Fictional Customer', 'email' => $id . '@example.com', 'phone' => '+4612345678', 'company' => '',
        'address' => 'Test Street 1', 'city' => 'Test City', 'postal_code' => '12345', 'country_code' => 'SE', 'country' => 'Sweden',
        'game_id' => 'cod2', 'game' => 'Call of Duty 2', 'slots' => 32, 'currency' => 'EUR', 'monthly_total' => 9.6,
        'invoice_acknowledged' => true, 'billing_mode' => 'automatic_monthly'];
}

// Models Stripe's idempotency responses, including an accepted request whose response times out.
final class FakeStripe {
    public array $calls = [], $cache = [], $objects = [];
    public bool $notificationFails = false, $customerTimeout = false, $sendTimeout = false, $wrongPrice = false, $externalFinalization = false;
    public int $customers = 0, $subscriptions = 0, $sends = 0;
    public function __invoke(string $method, string $url, array $headers, string $body): array {
        parse_str($body, $params);
        $path = (string)parse_url($url, PHP_URL_PATH);
        $key = null;
        foreach ($headers as $header) if (str_starts_with($header, 'Idempotency-Key: ')) $key = substr($header, 17);
        $this->calls[] = compact('method', 'path', 'params', 'key');
        if (str_contains($url, 'n8n.')) return ['status' => $this->notificationFails ? 503 : 200, 'body' => '{}'];
        if ($key !== null && isset($this->cache[$key])) return $this->cache[$key];
        if ($method === 'GET') {
            if (str_starts_with($path, '/v1/prices/')) {
                $object = ['id' => 'price_test', 'active' => true, 'currency' => 'eur', 'unit_amount' => $this->wrongPrice ? 300 : 30,
                    'billing_scheme' => 'per_unit', 'recurring' => ['interval' => 'month', 'interval_count' => 1, 'usage_type' => 'licensed']];
            } else {
                $id = basename($path);expect(isset($this->objects[$id]), 'Unexpected GET ' . $path);$object = $this->objects[$id];
            }
        } elseif ($path === '/v1/customers') {
            $object = ['id' => 'cus_fake' . ++$this->customers] + $params;
        } elseif ($path === '/v1/subscriptions') {
            $id = 'sub_fake' . ++$this->subscriptions;$invoiceId = 'in_fake' . $this->subscriptions;
            expect($params['automatic_tax']['enabled'] === 'false', 'Automatic tax should remain off.');
            expect($params['collection_method'] === 'send_invoice', 'Invoice payments must be selected.');
            $object = ['id' => $id, 'status' => 'active', 'cancel_at_period_end' => false, 'latest_invoice' => ['id' => $invoiceId]] + $params;
            $this->objects[$invoiceId] = ['id' => $invoiceId, 'livemode' => false, 'status' => 'draft', 'customer' => $params['customer'],
                'currency' => 'eur', 'total' => (int)$params['items'][0]['quantity'] * 30, 'collection_method' => 'send_invoice',
                'parent' => ['subscription_details' => ['subscription' => $id]], 'hosted_invoice_url' => null, 'amount_paid' => 0, 'created' => time()];
            if ($this->externalFinalization) { $this->externalFinalization = false;$this->objects[$invoiceId]['status'] = 'open'; }
        } elseif (preg_match('~^/v1/invoices/(in_[a-zA-Z0-9]+)/(finalize|send)$~', $path, $match)) {
            $object = $this->objects[$match[1]];
            if ($match[2] === 'finalize') {
                expect($params['auto_advance'] === 'false', 'First invoice finalization should avoid a second automatic send.');
                $object['status'] = 'open';$object['hosted_invoice_url'] = 'https://invoice.stripe.com/fake';
            } else { expect($object['status'] === 'open', 'Only open invoices should be sent.');$this->sends++; }
        } else throw new RuntimeException('Unexpected request ' . $path);
        $object['livemode'] = false;
        $this->objects[$object['id']] = $object;
        $response = ['status' => 200, 'body' => json_encode($object, JSON_THROW_ON_ERROR)];
        if ($key !== null) $this->cache[$key] = $response;
        if ($path === '/v1/customers' && $this->customerTimeout) { $this->customerTimeout = false;throw new BillingException('Simulated response timeout.'); }
        if (str_ends_with($path, '/send') && $this->sendTimeout) { $this->sendTimeout = false;throw new BillingException('Simulated response timeout.'); }
        return $response;
    }
}

$testRoot = dirname(__DIR__) . '/var/billing-tests-' . bin2hex(random_bytes(6));
$config = ['enabled' => true, 'mode' => 'test', 'key' => 'rk_test_' . bin2hex(random_bytes(12)), 'price' => 'price_test',
    'webhook_secret' => 'whsec_' . bin2hex(random_bytes(12)), 'storage' => $testRoot, 'due_days' => 7];
$store = new BillingStore($testRoot, 'test');
function ready(BillingStore $store, string $id): void { $order = $store->order($id);$order['next_attempt_at'] = 0;$store->save($order); }
function event(BillingStore $store, array $config, string $id, string $type, array $object, ?int $timestamp = null, bool $live = false): bool {
    $timestamp ??= time();$body = json_encode(['id' => $id, 'type' => $type, 'livemode' => $live, 'data' => ['object' => $object]], JSON_THROW_ON_ERROR);
    return billing_accept_event($store, $config, $body, 't=' . $timestamp . ',v1=' . hash_hmac('sha256', $timestamp . '.' . $body, $config['webhook_secret']));
}
function verify_private_config(string $root, array $config): void {
    $path = $root . '/billing.env';
    $settings = ['IG_BILLING_ENABLED' => '0', 'IG_STRIPE_MODE' => 'test', 'IG_STRIPE_SECRET_KEY' => $config['key'],
        'IG_STRIPE_PRICE_ID' => $config['price'], 'IG_STRIPE_WEBHOOK_SECRET' => $config['webhook_secret'],
        'IG_BILLING_STORAGE_DIR' => $root, 'IG_INVOICE_DUE_DAYS' => '7'];
    $contents = "# Private configuration\n";
    foreach ($settings as $name => $value) $contents .= $name . "='" . $value . "'\n";
    file_put_contents($path, $contents);chmod($path, 0600);
    $previousPath = getenv('IG_BILLING_CONFIG_FILE');$previousPrice = getenv('IG_STRIPE_PRICE_ID');
    try {
        putenv('IG_BILLING_CONFIG_FILE=' . $path);putenv('IG_STRIPE_PRICE_ID=price_envconflict');
        $loaded = billing_config();
        expect($loaded['enabled'] === false && $loaded['key'] === $config['key'] && $loaded['price'] === $config['price'], 'One private file must be authoritative over conflicting environment values.');
        billing_validate_config($loaded);
        expect(getenv('IG_STRIPE_SECRET_KEY') !== $config['key'], 'File secrets must not be copied into process environment.');
        file_put_contents($path, str_replace("IG_BILLING_ENABLED='0'", 'IG_BILLING_ENABLED=1', $contents));
        expect(billing_config()['enabled'], 'An updated private file must be picked up without restarting PHP.');
        foreach ([$contents . 'IG_BILLING_ENABLED=1', str_replace("IG_INVOICE_DUE_DAYS='7'", '', $contents),
            str_replace("IG_STRIPE_SECRET_KEY='" . $config['key'] . "'", "IG_STRIPE_SECRET_KEY='incomplete", $contents), $contents . 'echo forbidden'] as $invalid) {
            file_put_contents($path, $invalid);rejects(fn() => billing_config(), 503);
        }
        $literal = '$(printf never_execute)';
        file_put_contents($path, str_replace($config['key'], $literal, $contents));
        expect(billing_config()['key'] === $literal, 'Values must be read as literal data, with no shell execution.');
        file_put_contents($path, $contents);
        if (PHP_OS_FAMILY !== 'Windows') { chmod($path, 0644);clearstatcache(true, $path);rejects(fn() => billing_config(), 503);chmod($path, 0600);clearstatcache(true, $path); }
        rejects(fn() => billing_private_environment($root . '/missing.env', true), 503);
        rejects(fn() => billing_private_environment('relative.env'), 503);
        rejects(fn() => billing_private_environment(dirname(__DIR__) . '/public/countries.json'), 503);
    } finally {
        putenv($previousPath === false ? 'IG_BILLING_CONFIG_FILE' : 'IG_BILLING_CONFIG_FILE=' . $previousPath);
        putenv($previousPrice === false ? 'IG_STRIPE_PRICE_ID' : 'IG_STRIPE_PRICE_ID=' . $previousPrice);
    }
}
try {
    verify_private_config($testRoot, $config);
    billing_validate_config($config);
    rejects(fn() => billing_validate_config(array_replace($config, ['mode' => 'live'])), 503);
    expect(count(billing_countries()) === 249 && billing_countries()['SE'] === 'Sweden', 'Billing countries must use ISO codes.');
    $first = payload('order-first-test-0001');$store->enqueue($first, $config, '127.0.0.1');
    $retry = $first;$retry['submitted_at'] = 'later';$store->enqueue($retry, $config, '127.0.0.1');
    expect(count($store->files('orders')) === 1, 'The same reference must enqueue only once.');
    rejects(fn() => $store->enqueue(array_replace($first, ['slots' => 64]), $config, '127.0.0.1'), 409);
    $fake = new FakeStripe();$worker = new StripeOrderWorker($store, $config, $fake);
    $worker->run();$saved = $store->order($first['submission_id']);
    expect($saved['billing_state'] === 'invoice_sent' && $saved['notification_sent'], 'Both independent jobs should complete.');
    expect($fake->subscriptions === 1 && $fake->sends === 1 && $fake->customers === 1, 'Exactly one subscription and invoice email request.');
    $customer = $fake->objects[$saved['customer_id']];$subscription = $fake->objects[$saved['subscription_id']];
    expect($customer['email'] === $first['email'] && $customer['preferred_locales'] === ['en'] && $customer['address']['country'] === 'SE', 'Use website contact, English and structured address.');
    expect($subscription['items'][0]['quantity'] === '32' && $subscription['days_until_due'] === '7', 'Monthly price must use slot quantity and due date.');
    $worker->run();expect($fake->sends === 1 && $fake->subscriptions === 1, 'Repeated worker execution must not bill twice.');

    $id = 'order-timeout-test-02';$store->enqueue(payload($id), $config, '127.0.0.1');$fake->customerTimeout = true;
    $worker->run();expect($store->order($id)['billing_state'] === 'queued', 'Uncertain customer response must remain retriable.');
    ready($store, $id);$fake->sendTimeout = true;$worker->run();
    expect($store->order($id)['billing_state'] === 'queued', 'Uncertain send response must remain retriable.');
    ready($store, $id);$worker->run();
    expect($store->order($id)['billing_state'] === 'invoice_sent' && $fake->customers === 2 && $fake->subscriptions === 2 && $fake->sends === 2, 'Accepted operations must reuse their original idempotency keys after timeouts.');

    $id = 'order-notify-test-003';$store->enqueue(payload($id), $config, '127.0.0.1');$fake->notificationFails = true;$worker->run();
    expect($store->order($id)['billing_state'] === 'invoice_sent' && !$store->order($id)['notification_sent'], 'Notification failure must not stop invoice delivery.');
    $fake->notificationFails = false;ready($store, $id);$worker->run();expect($fake->sends === 3 && $store->order($id)['notification_sent'], 'Retrying notification must not send another invoice.');

    $id = 'order-expired-test-04';$store->enqueue(payload($id), $config, '127.0.0.1');$fake->customerTimeout = true;$fake->notificationFails = true;$worker->run();
    $stale = $store->order($id);$stale['requests']['customer']['first_attempt_at'] = time() - 24 * 3600;$stale['next_attempt_at'] = 0;$store->save($stale);
    $before = $fake->customers;$worker->run();expect($store->order($id)['billing_state'] === 'manual_review' && $fake->customers === $before, 'Expired uncertain operations must stop for reconciliation.');
    $fake->notificationFails = false;ready($store, $id);$worker->run();expect($store->order($id)['notification_sent'], 'Manual billing review must not prevent Telegram retry.');
    expect(!empty($store->order($id)['review_reason']), 'Notification retry must preserve the reason billing stopped.');

    $wrongConfig = $config;$wrongConfig['price'] = 'price_wrong';$id = 'order-price-test-0005';$store->enqueue(payload($id), $wrongConfig, '127.0.0.1');
    $fake->wrongPrice = true;$worker->run();expect(empty($store->order($id)['customer_id']), 'Reject unexpected configured pricing before creating customers.');$fake->wrongPrice = false;

    rejects(fn() => billing_accept_event($store, $config, '{}', 't=' . time() . ',v1=invalid'), 400);
    rejects(fn() => event($store, $config, 'evt_expired', 'invoice.paid', [], time() - 600), 400);
    rejects(fn() => event($store, $config, 'evt_wrongMode', 'invoice.paid', [], null, true), 400);
    $invoice = $fake->objects[$saved['invoice_id']];$invoice['status'] = 'paid';$invoice['amount_paid'] = 960;$fake->objects[$invoice['id']] = $invoice;
    expect(event($store, $config, 'evt_firstPaid', 'invoice.paid', $invoice), 'Accept signed event.');
    event($store, $config, 'evt_firstPaid', 'invoice.paid', $invoice);
    expect(count($store->files('events')) === 1, 'Webhook retries must only enqueue once.');
    $worker->processEvents();expect($store->order($first['submission_id'])['payment_status'] === 'paid', 'Payment state must come from verified Stripe data.');
    $new = $invoice;$new['id'] = 'in_renewal';$new['status'] = 'open';$new['created']++;$new['amount_paid'] = 0;$fake->objects[$new['id']] = $new;
    event($store, $config, 'evt_renewalFinalized', 'invoice.finalized', $new);$worker->processEvents();
    expect($store->order($first['submission_id'])['payment_status'] === 'awaiting_payment', 'A new monthly invoice must be unpaid before any payment attempt.');
    event($store, $config, 'evt_lateFirstPaid', 'invoice.paid', $invoice);$worker->processEvents();
    expect($store->order($first['submission_id'])['latest_invoice_id'] === 'in_renewal' && $store->order($first['submission_id'])['payment_status'] === 'awaiting_payment', 'An old paid invoice must not mark the new unpaid month as paid.');
    $fake->objects[$saved['subscription_id']]['status'] = 'canceled';
    event($store, $config, 'evt_canceled', 'customer.subscription.deleted', ['id' => $saved['subscription_id']]);$worker->processEvents();
    expect($store->order($first['submission_id'])['subscription_status'] === 'canceled', 'Track canceled subscriptions.');
    $fake->objects[$new['id']]['status'] = 'void';event($store, $config, 'evt_voided', 'invoice.voided', $new);$worker->processEvents();
    expect($store->order($first['submission_id'])['payment_status'] === 'void', 'Track a voided latest invoice.');
    $id = 'order-external-test06';$store->enqueue(payload($id), $config, '127.0.0.1');$fake->externalFinalization = true;$before = $fake->sends;$worker->run();
    expect($store->order($id)['billing_state'] === 'manual_review' && $fake->sends === $before, 'An already finalized external invoice must be inspected before resending.');
    $rate = payload('rate-test-0000000001');$rate['email'] = 'rate@example.com';
    for ($i = 1; $i <= 5; $i++) { $rate['submission_id'] = 'rate-test-000000000' . $i;$store->enqueue($rate, $config, '192.0.2.1'); }
    $rate['submission_id'] = 'rate-test-0000000006';rejects(fn() => $store->enqueue($rate, $config, '192.0.2.1'), 429);
    echo "Passed: durable queue, server pricing, English customer details, monthly invoice requests, independent notification retries, idempotency after uncertain responses, stale-operation protection, rate limits, signed webhooks and renewal/cancellation state. No external requests or emails.\n";
} finally {
    // Delete only the randomly named directory this test created, after checking its parent.
    $real = realpath($testRoot);$parent = realpath(dirname(__DIR__) . '/var');
    if ($real !== false && dirname($real) === $parent && str_starts_with(basename($real), 'billing-tests-')) {
        $files = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($real, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST);
        foreach ($files as $file) { if ($file->isDir()) rmdir($file->getPathname());else unlink($file->getPathname()); }
        rmdir($real);
    }
}
