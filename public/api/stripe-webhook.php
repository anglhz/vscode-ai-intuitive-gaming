<?php
declare(strict_types=1);
require __DIR__ . '/billing.php';
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex, nofollow');
try {
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') throw new BillingException('Method not allowed.', 405);
    $config = billing_config();
    billing_validate_config($config);
    $body = file_get_contents('php://input', false, null, 0, 1000001);
    if ($body === false || strlen($body) > 1000000) throw new BillingException('Event is too large.', 413);
    $store = new BillingStore($config['storage'], $config['mode']);
    billing_accept_event($store, $config, $body, $_SERVER['HTTP_STRIPE_SIGNATURE'] ?? '');
    echo '{"received":true}';
} catch (BillingException $e) {
    http_response_code($e->httpStatus);
    echo json_encode(['error' => $e->httpStatus < 500 ? $e->getMessage() : 'Webhook processing is unavailable.']);
} catch (Throwable $e) {
    http_response_code(500);
    echo '{"error":"Webhook processing is unavailable."}';
}
