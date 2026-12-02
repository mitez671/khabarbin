<?php
declare(strict_types=1);

ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function reply(array $body, int $status = 200): never
{
    http_response_code($status);
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);
    exit;
}

$path = parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH);
$action = is_string($path) ? trim($path, '/') : '';
$required = ['curl', 'dom', 'simplexml', 'mbstring'];
$missing = array_values(array_filter($required, static fn (string $name): bool => !extension_loaded($name)));
$private = require __DIR__ . '/private_path.php';
$configFile = $private . '/config.php';
try {
    $settings = is_file($configFile) ? require $configFile : [];
} catch (Throwable $err) {
    error_log('Khabarbin configuration could not be loaded: ' . get_class($err));
    reply(['error' => 'خواندن تنظیمات سرور ممکن نشد.'], 503);
}
if (!is_array($settings)) {
    reply(['error' => 'تنظیمات سرور معتبر نیست.'], 503);
}
$fromEnv = getenv('NEWS_ACCESS_TOKEN');
$token = trim((string) ($settings['access_token'] ?? ($fromEnv === false ? '' : $fromEnv)));
$lexicon = $private . '/lexicon';
$translation = is_readable($lexicon . '/news.tsv') && is_readable($lexicon . '/wiktionary.tsv');
$cacheDirectory = $private . '/cache';
$writable = is_writable(is_dir($cacheDirectory) ? $cacheDirectory : $private);
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    header('Allow: GET');
    reply(['error' => 'روش درخواست پشتیبانی نمی‌شود.'], 405);
}
if ($action === 'api/health') {
    reply([
        'ok' => !$missing && $writable && $translation && strlen($token) >= 24 && strlen($token) <= 300,
        'translation_configured' => $translation,
        'translation_engine' => 'dictionary-rules',
        'access_configured' => strlen($token) >= 24 && strlen($token) <= 300,
        'missing_extensions' => $missing,
        'cache_writable' => $writable,
        'runtime' => 'php',
    ]);
}
if (!in_array($action, ['api/headlines', 'api/story', 'api/summaries'], true)) {
    reply(['error' => 'مسیر پیدا نشد.'], 404);
}
if ($missing || strlen($token) < 24 || strlen($token) > 300 || !$translation || !$writable) {
    reply(['error' => 'نصب یا تنظیمات سرور خبربین کامل نیست.'], 503);
}
$authorization = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
if (!hash_equals('Bearer ' . $token, trim($authorization))) {
    reply(['error' => 'رمز دسترسی سرور را بررسی کنید.'], 401);
}
$category = $_GET['category'] ?? '';
if (!is_string($category)) {
    reply(['error' => 'بخش پیدا نشد.'], 404);
}
if (function_exists('set_time_limit')) {
    @set_time_limit(240);
}
try {
    require $private . '/backend.php';
    $backend = new Khabarbin\Backend($private, $settings);
    if (!$backend->hasCategory($category)) {
        reply(['error' => 'بخش پیدا نشد.'], 404);
    }
    $fresh = ($_GET['refresh'] ?? '') === '1';
    if ($action === 'api/story') {
        $id = $_GET['id'] ?? '';
        if (!is_string($id) || !preg_match('/\A[a-f0-9]{20}\z/D', $id)) {
            reply(['error' => 'شناسهٔ خبر معتبر نیست.'], 400);
        }
        reply($backend->story($category, $id));
    }
    if ($action === 'api/summaries') {
        reply($backend->summaries($category, $fresh));
    }
    $offset = $_GET['offset'] ?? '0';
    if (!is_string($offset) || !preg_match('/\A[0-9]{1,3}\z/D', $offset)) {
        reply(['error' => 'شمارهٔ صفحه نامعتبر است.'], 400);
    }
    reply($backend->headlines($category, $fresh, (int) $offset));
} catch (Khabarbin\NewsError $err) {
    reply(['error' => $err->getMessage()], 503);
} catch (Throwable $err) {
    error_log('Khabarbin API: ' . get_class($err) . ' at ' . basename($err->getFile()) . ':' . $err->getLine());
    reply(['error' => 'دریافت خبر کامل نشد.'], 502);
}
