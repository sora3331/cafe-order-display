<?php
declare(strict_types=1);

require_once __DIR__ . '/CafeDatabase.php';

function cafeRespond(int $status, array $body): void
{
    http_response_code($status);
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('Content-Type: application/json; charset=utf-8');
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') {
        echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    }
    exit;
}

function cafeRequestBody(?string $publicOrigin = null): array
{
    if (strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) !== 'application/json') {
        throw new CafeApiError(415, 'JSON_REQUIRED', 'JSON形式で送信してください。');
    }
    $origin = $_SERVER['HTTP_ORIGIN'] ?? null;
    $scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
    $expectedOrigin = $publicOrigin ?? $scheme . '://' . ($_SERVER['HTTP_HOST'] ?? '');
    if ($origin !== null && $origin !== $expectedOrigin) {
        throw new CafeApiError(403, 'ORIGIN_NOT_ALLOWED', '別のサイトからの操作は許可されていません。');
    }
    $raw = file_get_contents('php://input', false, null, 0, 65537);
    if ($raw === false) { throw new CafeApiError(400, 'INVALID_JSON', '送信データを読み取れません。'); }
    if (strlen($raw) > 65536) { throw new CafeApiError(413, 'BODY_TOO_LARGE', '送信データが大きすぎます。'); }
    try {
        $parsed = json_decode($raw, false, 64, JSON_THROW_ON_ERROR);
        if (!$parsed instanceof stdClass) { throw new JsonException('Object required'); }
        return json_decode($raw, true, 64, JSON_THROW_ON_ERROR);
    } catch (JsonException $error) {
        throw new CafeApiError(400, 'INVALID_JSON', 'JSON形式が不正です。');
    }
}

// Both the local router and file-based school endpoints use this same API.
function cafeServeApi(string $path, ?string $databasePath = null, ?string $publicOrigin = null): void
{
    try {
        $routes = [
            '/api/health' => ['GET', 'health'], '/api/state' => ['GET', 'getState'],
            '/api/events' => ['GET', 'getEvents'], '/api/transition' => ['POST', 'transition'],
            '/api/reset' => ['POST', 'reset'], '/api/ticket-limits' => ['POST', 'setTicketLimits'],
            '/api/category-visibility' => ['POST', 'setCategoryVisibility'],
        ];
        if (!isset($routes[$path])) { cafeRespond(404, ['success' => false, 'error' => 'API_NOT_FOUND']); }
        [$expected, $handler] = $routes[$path];
        $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
        if ($method !== $expected && !($path === '/api/health' && $method === 'HEAD')) {
            header('Allow: ' . $expected);
            cafeRespond(405, ['success' => false, 'error' => 'METHOD_NOT_ALLOWED']);
        }
        $input = $expected === 'POST' ? cafeRequestBody($publicOrigin) : [];
        $database = new CafeDatabase($databasePath ?: (getenv('CAFE_PHP_DB_PATH') ?: dirname(__DIR__) . '/data/cafe-php-demo.sqlite'));
        switch ($handler) {
            case 'getEvents':
                $result = $database->getEvents($_GET['afterEventId'] ?? 0, $_GET['limit'] ?? 100);
                break;
            case 'health':
                $result = $database->health() + ['host' => getenv('CAFE_PHP_HOST') ?: '127.0.0.1', 'port' => (int)($_SERVER['SERVER_PORT'] ?? 5550)];
                break;
            case 'getState':
                $result = $database->getState();
                break;
            default:
                $result = $database->$handler($input);
        }
        cafeRespond(200, $result);
    } catch (CafeApiError $error) {
        cafeRespond($error->status, ['success' => false, 'error' => $error->errorCode, 'message' => $error->getMessage()]);
    } catch (Throwable $error) {
        error_log((string)$error);
        cafeRespond(500, ['success' => false, 'error' => 'INTERNAL_SERVER_ERROR', 'message' => 'サーバーで保存処理に失敗しました。']);
    }
}
