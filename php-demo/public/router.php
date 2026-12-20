<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/src/CafeApi.php';

header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

try {
    $path = rawurldecode(parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '/');
    $method = $_SERVER['REQUEST_METHOD'];
    if (strpos($path, '/api/') === 0) { cafeServeApi($path); }

    if ($method !== 'GET' && $method !== 'HEAD') { cafeRespond(405, ['error' => 'METHOD_NOT_ALLOWED']); }
    if ($path === '/') {
        header('Location: /prototype/display.html', true, 302);
        exit;
    }
    // Only frontend assets are served. Sources, DBs, logs and runtimes stay private.
    $allowedPage = in_array($path, ['/prototype/staff.html', '/prototype/staff-drag.html', '/prototype/display.html'], true);
    $allowedAsset = preg_match('~^/prototype/(?:css|js|audio|reference)/[^\\\\\x00]+\.(?:css|js|json|mp3|wav|jpg|jpeg|png|svg|woff2?)$~i', $path) === 1;
    if (!$allowedPage && !$allowedAsset) { cafeRespond(404, ['error' => 'NOT_FOUND']); }
    $prototype = realpath(dirname(__DIR__, 2) . '/prototype');
    $file = realpath($prototype . '/' . substr($path, strlen('/prototype/')));
    $assetDirectory = $allowedPage ? $prototype : realpath($prototype . '/' . explode('/', $path)[2]);
    if (!$file || !$assetDirectory || strpos($file, $assetDirectory . DIRECTORY_SEPARATOR) !== 0 || !is_file($file)) {
        cafeRespond(404, ['error' => 'NOT_FOUND']);
    }
    $mimes = ['html' => 'text/html; charset=utf-8', 'css' => 'text/css; charset=utf-8', 'js' => 'text/javascript; charset=utf-8',
        'json' => 'application/json', 'mp3' => 'audio/mpeg', 'wav' => 'audio/wav', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg',
        'png' => 'image/png', 'svg' => 'image/svg+xml', 'woff' => 'font/woff', 'woff2' => 'font/woff2'];
    header('Content-Type: ' . $mimes[strtolower(pathinfo($file, PATHINFO_EXTENSION))]);
    header('Accept-Ranges: bytes');
    $size = filesize($file);
    $start = 0;
    $end = $size - 1;
    $range = $_SERVER['HTTP_RANGE'] ?? null;
    if ($range !== null && $method === 'GET') {
        if (!preg_match('/^bytes=(\d*)-(\d*)$/D', $range, $matches) || ($matches[1] === '' && $matches[2] === '')) {
            header('Content-Range: bytes */' . $size);
            cafeRespond(416, ['error' => 'INVALID_RANGE']);
        }
        if ($matches[1] === '') { $start = max(0, $size - (int)$matches[2]); }
        else { $start = (int)$matches[1]; $end = $matches[2] === '' ? $end : min($end, (int)$matches[2]); }
        if ($start > $end || $start >= $size) {
            header('Content-Range: bytes */' . $size);
            cafeRespond(416, ['error' => 'INVALID_RANGE']);
        }
        http_response_code(206);
        header("Content-Range: bytes $start-$end/$size");
    }
    header('Content-Length: ' . ($end - $start + 1));
    if ($method === 'GET') {
        $stream = fopen($file, 'rb');
        fseek($stream, $start);
        $remaining = $end - $start + 1;
        while ($remaining > 0 && !feof($stream)) {
            $chunk = fread($stream, min(65536, $remaining));
            echo $chunk;
            $remaining -= strlen($chunk);
        }
        fclose($stream);
    }
} catch (CafeApiError $error) {
    cafeRespond($error->status, ['success' => false, 'error' => $error->errorCode, 'message' => $error->getMessage()]);
} catch (Throwable $error) {
    error_log((string)$error);
    cafeRespond(500, ['success' => false, 'error' => 'INTERNAL_SERVER_ERROR', 'message' => 'サーバーで保存処理に失敗しました。']);
}
