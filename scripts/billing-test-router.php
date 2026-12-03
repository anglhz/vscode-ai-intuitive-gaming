<?php
// Local test server only; never deploy scripts/ as the public document root.
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$handlers = ['/api/forms' => 'forms.php', '/api/stripe-webhook' => 'stripe-webhook.php'];
if (isset($handlers[$path])) { require dirname(__DIR__) . '/public/api/' . $handlers[$path];return true; }
return false;
