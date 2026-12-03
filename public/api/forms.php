<?php
declare(strict_types=1);
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex, nofollow');
function reply(array $data, int $status = 200): void {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}
function clean($value, int $max = 2000): string {
    if (!is_string($value)) return '';
    $value = trim($value);
    return function_exists('mb_substr') ? mb_substr($value, 0, $max, 'UTF-8') : substr($value, 0, $max);
}
require __DIR__ . '/billing.php';
$billing = ['enabled' => false, 'due_days' => 7];
$billingMode = 'manual';
$billingSetupError = false;
try {
    $billing = billing_config();
    $billingMode = $billing['enabled'] ? 'automatic_monthly' : 'manual';
    if ($billing['enabled']) {
        billing_validate_config($billing);
        $billingStore = new BillingStore($billing['storage'], $billing['mode']);
    }
} catch (Throwable $e) {
    $billingSetupError = true;
}
if (($_SERVER['REQUEST_METHOD'] ?? '') === 'GET' && ($_GET['configuration'] ?? '') === '1') {
    if ($billingSetupError) reply(['error' => 'Ordering is temporarily unavailable. Please email contact@intuitive-gaming.com.'], 503);
    $configuration = ['billing_mode' => $billingMode, 'due_days' => $billing['due_days']];
    if ($billing['enabled']) $configuration['environment'] = $billing['mode'];
    reply($configuration);
}
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') reply(['error' => 'Method not allowed.'], 405);
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
$host = strtolower(explode(':', $_SERVER['HTTP_HOST'] ?? '')[0]);
if ($origin !== '' && (strtolower((string)parse_url($origin, PHP_URL_HOST)) !== $host || !in_array(parse_url($origin, PHP_URL_SCHEME), ['http', 'https'], true))) {
    reply(['error' => 'Please submit from this website.'], 403);
}
if (stripos($_SERVER['CONTENT_TYPE'] ?? '', 'application/json') === false) reply(['error' => 'Invalid submission format.'], 415);
$body = file_get_contents('php://input', false, null, 0, 20001);
if ($body === false || strlen($body) > 20000) reply(['error' => 'Submission is too large.'], 413);
$raw = json_decode($body, true);
if (!is_array($raw) || json_last_error() !== JSON_ERROR_NONE) reply(['error' => 'Invalid submission.'], 400);
if (clean($raw['company_website'] ?? '') !== '') reply(['error' => 'Unable to accept this submission.'], 400);
$type = $raw['type'] ?? '';
if (!in_array($type, ['contact_form', 'order_form'], true)) reply(['error' => 'Invalid form type.'], 400);
$name = clean($raw['name'] ?? '', 120);
$email = clean($raw['email'] ?? '', 254);
if (strlen($name) < 2 || !filter_var($email, FILTER_VALIDATE_EMAIL)) reply(['error' => 'Please enter your name and a valid email address.'], 400);
$id = clean($raw['submission_id'] ?? '', 80);
if (!preg_match('/^[a-zA-Z0-9-]{16,80}$/D', $id)) reply(['error' => 'Please reload the page and try again.'], 400);
$payload = ['type' => $type, 'website' => 'Intuitive-Gaming.com', 'submission_id' => $id, 'submitted_at' => gmdate('Y-m-d\TH:i:s\Z'), 'name' => $name, 'email' => $email, 'phone' => clean($raw['phone'] ?? '', 60)];
if ($type === 'contact_form') {
    $payload['subject'] = clean($raw['subject'] ?? '', 160);
    $payload['message'] = clean($raw['message'] ?? '', 5000);
    if ($payload['subject'] === '' || strlen($payload['message']) < 10) reply(['error' => 'Please add a subject and a message of at least 10 characters.'], 400);
} else {
    if ($billingSetupError) reply(['error' => 'Ordering is temporarily unavailable. Please email contact@intuitive-gaming.com.'], 503);
    if (($raw['billing_mode'] ?? 'manual') !== $billingMode) reply(['error' => 'The billing process has changed. Please reload this page and review your order again.'], 409);
    $games = ['cod1' => 'Call of Duty', 'uo' => 'Call of Duty: United Offensive', 'cod2' => 'Call of Duty 2', 'cod4' => 'Call of Duty 4'];
    $gameId = $raw['game_id'] ?? '';
    $slots = filter_var($raw['slots'] ?? null, FILTER_VALIDATE_INT);
    if (!is_string($gameId) || !isset($games[$gameId]) || $slots === false || $slots < 10 || $slots > 64) reply(['error' => 'Please choose a valid game and slot count.'], 400);
    foreach (['address', 'city', 'postal_code', 'country'] as $key) {
        $payload[$key] = clean($raw[$key] ?? '', 160);
        if ($payload[$key] === '') reply(['error' => 'Please complete your billing address.'], 400);
    }
    if ($billing['enabled']) {
        $countryCode = clean($raw['country_code'] ?? '', 2);
        $countries = billing_countries();
        if (!isset($countries[$countryCode])) reply(['error' => 'Please choose a valid billing country.'], 400);
        if (strlen($payload['phone']) > 20) reply(['error' => 'Please use a phone number of at most 20 characters.'], 400);
        $payload['country_code'] = $countryCode;
        $payload['country'] = $countries[$countryCode];
    }
    if (($raw['invoice_acknowledged'] ?? false) !== true) reply(['error' => 'Please confirm the invoice and setup process.'], 400);
    $payload = array_merge($payload, ['game_id' => $gameId, 'game' => $games[$gameId], 'slots' => $slots, 'currency' => 'EUR', 'price_per_slot' => 0.30, 'monthly_total' => round($slots * 0.30, 2), 'billing_period' => 'monthly', 'company' => clean($raw['company'] ?? '', 160), 'server_name' => clean($raw['server_name'] ?? '', 160), 'discord' => clean($raw['discord'] ?? '', 120), 'message' => clean($raw['message'] ?? '', 5000), 'payment_method' => 'invoice', 'payment_status' => 'awaiting_invoice', 'invoice_acknowledged' => true]);
    if ($billing['enabled']) {
        $payload['billing_mode'] = $billingMode;
        $payload['invoice_due_days'] = $billing['due_days'];
        $payload['consent_version'] = 'monthly-invoice-2026-12-03';
        try {
            $ip = $_SERVER['REMOTE_ADDR'] ?? '';
            // Only our local reverse proxy may supply the client IP header.
            if (in_array($ip, ['127.0.0.1', '::1'], true)) $ip = $_SERVER['HTTP_X_REAL_IP'] ?? $ip;
            $billingStore->enqueue($payload, $billing, $ip);
        } catch (BillingException $e) {
            reply(['error' => $e->httpStatus < 500 ? $e->getMessage() : 'We could not save your order. Please try again shortly.'], $e->httpStatus);
        } catch (Throwable $e) {
            reply(['error' => 'We could not save your order. Please try again shortly.'], 503);
        }
        reply(['ok' => true, 'submission_id' => $id, 'billing_mode' => $billingMode], 202);
    }
}
if (!function_exists('curl_init')) reply(['error' => 'Form delivery is unavailable. Please email contact@intuitive-gaming.com.'], 503);
$curl = curl_init('https://n8n.fertekz.com/webhook/contact-forms');
curl_setopt_array($curl, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE), CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'X-Submission-Id: ' . $id], CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 15, CURLOPT_SSL_VERIFYPEER => true, CURLOPT_SSL_VERIFYHOST => 2]);
$result = curl_exec($curl);
$status = (int)curl_getinfo($curl, CURLINFO_HTTP_CODE);
curl_close($curl);
if ($result === false || $status < 200 || $status >= 300) reply(['error' => 'We could not confirm delivery. Your details are still here. Please try again shortly.'], 502);
reply(['ok' => true, 'submission_id' => $id]);
