<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require dirname(__DIR__, 2) . '/public/api/billing.php';
try {
    $config = billing_config();
    if (!$config['enabled'] && !in_array('--check', $argv, true)) {
        echo 'Automatic billing is disabled.' . PHP_EOL;
        exit;
    }
    billing_validate_config($config);
    $store = new BillingStore($config['storage'], $config['mode']);
    $worker = new StripeOrderWorker($store, $config);
    if (in_array('--check', $argv, true)) {
        $worker->checkPrice($config['price']);
        echo 'Billing configuration verified: ' . $config['mode'] . ', EUR 0.30/slot/month, ' . $config['due_days'] . ' days to pay.' . PHP_EOL;
    } else {
        $report = $worker->run();
        echo json_encode($report, JSON_THROW_ON_ERROR) . PHP_EOL;
        if (!empty($report['manual_review'])) exit(2);
        if (!empty($report['pending']) || !empty($report['pending_events'])) exit(1);
    }
} catch (Throwable $e) {
    // Avoid printing credentials or upstream response bodies, even on cron failures.
    fwrite(STDERR, 'Billing worker failed. Check private configuration, PHP cURL, storage permissions and Stripe request logs.' . PHP_EOL);
    exit(1);
}
