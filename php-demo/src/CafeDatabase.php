<?php
declare(strict_types=1);

final class CafeApiError extends RuntimeException
{
    public int $status;
    public string $errorCode;

    public function __construct(int $status, string $errorCode, string $message)
    {
        $this->status = $status;
        $this->errorCode = $errorCode;
        parent::__construct($message);
    }
}

final class CafeDatabase
{
    private PDO $db;
    private string $databasePath;
    private const MAX_TICKET_COUNT = 45;
    private const CATEGORIES = [
        ['id' => 'curry', 'name' => 'カレー', 'className' => 'category-curry', 'color' => '#f2c200', 'contrast' => '#111111', 'soft' => '#fff7cc'],
        ['id' => 'pasta', 'name' => 'パスタ', 'className' => 'category-pasta', 'color' => '#15803d', 'contrast' => '#ffffff', 'soft' => '#dcfce7'],
        ['id' => 'bowl', 'name' => 'アラカルト', 'className' => 'category-donburi', 'color' => '#2563eb', 'contrast' => '#ffffff', 'soft' => '#dbeafe'],
        ['id' => 'hot_sandwich', 'name' => 'ホットサンド', 'className' => 'category-hot-sand', 'color' => '#be185d', 'contrast' => '#ffffff', 'soft' => '#fce1ee'],
    ];
    private const TRANSITIONS = [
        'mark_ready' => ['preparing', 'ready'],
        'restore_ready' => ['picked_up', 'ready'],
        'back_to_preparing' => ['ready', 'preparing'],
        'back_to_unused' => ['preparing', 'unused'],
        'mark_picked_up' => ['ready', 'picked_up'],
    ];

    public function __construct(string $databasePath)
    {
        $this->databasePath = $databasePath;
        $directory = dirname($databasePath);
        if (!is_dir($directory) && !mkdir($directory, 0700, true) && !is_dir($directory)) {
            throw new RuntimeException('Cannot create PHP demo data directory');
        }
        $this->db = new PDO('sqlite:' . $databasePath, null, null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_TIMEOUT => 5,
        ]);
        $this->db->exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON');
        // Existing databases are never reseeded by polling requests.
        if (!$this->query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'system_meta'")->fetch()) {
            $this->initialize();
        }
        $this->migrateTicketNumbers();
    }

    private function migrateTicketNumbers(): void
    {
        $legacy = '/number\s+BETWEEN\s+1\s+AND\s+25/i';
        $definition = $this->query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'order_states'")->fetchColumn();
        if (!$definition || !preg_match($legacy, $definition)) { return; }
        $this->transaction(function () use ($legacy) {
            $definition = $this->query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'order_states'")->fetchColumn();
            if (!preg_match($legacy, $definition)) { return; }
            $indexes = $this->query("SELECT sql FROM sqlite_master WHERE tbl_name = 'order_states' AND type IN ('index', 'trigger') AND sql IS NOT NULL")->fetchAll();
            $expanded = preg_replace('/CREATE TABLE\s+(?:IF NOT EXISTS\s+)?[\"]?order_states[\"]?/i', 'CREATE TABLE order_states_expanded', $definition, 1);
            $expanded = preg_replace($legacy, 'number BETWEEN 1 AND 45', $expanded, 1);
            $this->db->exec($expanded);
            $this->db->exec('INSERT INTO order_states_expanded SELECT * FROM order_states');
            $this->db->exec('DROP TABLE order_states');
            $this->db->exec('ALTER TABLE order_states_expanded RENAME TO order_states');
            foreach ($indexes as $index) { $this->db->exec($index['sql']); }
        });
    }

    private function ensureTicketNumbers(string $id, int $limit, string $now): void
    {
        $last = (int)$this->query('SELECT COALESCE(MAX(number), 0) FROM order_states WHERE category_id = ?', [$id])->fetchColumn();
        for ($number = $last + 1; $number <= $limit; $number++) {
            $this->query("INSERT INTO order_states (category_id, number, state, revision, queue_order, updated_at) VALUES (?, ?, 'unused', 0, ?, ?)", [$id, $number, $number, $now]);
        }
    }

    private function query(string $sql, array $args = []): PDOStatement
    {
        $statement = $this->db->prepare($sql);
        foreach (array_values($args) as $index => $value) {
            $statement->bindValue($index + 1, $value, $value === null ? PDO::PARAM_NULL : (is_int($value) ? PDO::PARAM_INT : PDO::PARAM_STR));
        }
        $statement->execute();
        return $statement;
    }

    private static function now(): string
    {
        return (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z');
    }

    private static function uuid(): string
    {
        $bytes = random_bytes(16);
        $bytes[6] = chr((ord($bytes[6]) & 15) | 64);
        $bytes[8] = chr((ord($bytes[8]) & 63) | 128);
        $hex = bin2hex($bytes);
        return substr($hex, 0, 8) . '-' . substr($hex, 8, 4) . '-' . substr($hex, 12, 4) . '-' . substr($hex, 16, 4) . '-' . substr($hex, 20);
    }

    private function transaction(callable $operation, bool $write = true)
    {
        $this->db->exec($write ? 'BEGIN IMMEDIATE' : 'BEGIN');
        try {
            $result = $operation();
            $this->db->exec('COMMIT');
            return $result;
        } catch (Throwable $error) {
            $this->db->exec('ROLLBACK');
            throw $error;
        }
    }

    private function initialize(): void
    {
        $this->db->exec('PRAGMA journal_mode = WAL');
        $this->transaction(function () {
            $this->db->exec(file_get_contents(__DIR__ . '/schema.sql'));
            $now = self::now();
            foreach (self::CATEGORIES as $category) {
                for ($number = 1; $number <= 25; $number++) {
                    $this->query("INSERT OR IGNORE INTO order_states (category_id, number, state, revision, queue_order, updated_at) VALUES (?, ?, 'unused', 0, ?, ?)", [$category['id'], $number, $number, $now]);
                }
                if ($this->meta('ticket_limit:' . $category['id']) === null) {
                    $this->setMeta('ticket_limit:' . $category['id'], 25);
                }
            }
            foreach (['state_revision' => 0, 'state_sequence' => 0, 'state_updated_at' => $now] as $key => $value) {
                if ($this->meta($key) === null) { $this->setMeta($key, $value); }
            }
        });
    }

    private function meta(string $key, $fallback = null)
    {
        $row = $this->query('SELECT value FROM system_meta WHERE key = ?', [$key])->fetch();
        return $row ? $row['value'] : $fallback;
    }

    private function setMeta(string $key, $value): void
    {
        $this->query('INSERT INTO system_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [$key, (string)$value]);
    }

    private function increment(string $key): int
    {
        $next = (int)$this->meta($key, 0) + 1;
        $this->setMeta($key, $next);
        return $next;
    }

    private function settings(string $kind): array
    {
        $result = [];
        foreach (self::CATEGORIES as $category) {
            $result[$category['id']] = $kind === 'ticket_limit'
                ? (int)$this->meta('ticket_limit:' . $category['id'], 25)
                : $this->meta('category_visible:' . $category['id'], '1') !== '0';
        }
        return $result;
    }

    private static function category($id): array
    {
        foreach (self::CATEGORIES as $category) {
            if ($category['id'] === $id) { return $category; }
        }
        throw new CafeApiError(400, 'INVALID_CATEGORY', 'カテゴリが不正です。');
    }

    private static function integer($value, int $min, int $max, string $code): int
    {
        if ((!is_int($value) && !is_float($value) && !is_string($value)) || !is_numeric($value) ||
            !is_finite((float)$value) || floor((float)$value) !== (float)$value || $value < $min || $value > $max) {
            throw new CafeApiError(400, $code, '番号・枚数または取得条件が不正です。');
        }
        return (int)$value;
    }

    private function latestEventId(): int
    {
        return (int)$this->query('SELECT COALESCE(MAX(event_id), 0) FROM state_events')->fetchColumn();
    }

    private static function isList(array $values): bool
    {
        return $values === [] || array_keys($values) === range(0, count($values) - 1);
    }

    private function order(array $row): array
    {
        return [
            'orderId' => $row['order_id'], 'categoryId' => $row['category_id'], 'number' => (int)$row['number'],
            'status' => $row['state'], 'revision' => (int)$row['revision'], 'createdAt' => $row['created_at'],
            'preparedAt' => $row['preparing_at'], 'preparedOrder' => $row['preparing_order'] === null ? null : (int)$row['preparing_order'],
            'readyAt' => $row['completed_at'], 'readyOrder' => $row['completed_order'] === null ? null : (int)$row['completed_order'],
            'pickedUpAt' => $row['picked_up_at'], 'updatedAt' => $row['updated_at'],
        ];
    }

    public function getState(): array
    {
        // All rows, counters and settings belong to one consistent read snapshot.
        return $this->transaction(function () {
            $limits = $this->settings('ticket_limit');
            $visibility = $this->settings('category_visible');
            $categories = [];
            $orders = [];
            foreach (self::CATEGORIES as $category) {
                $id = $category['id'];
                $categories[] = $category + ['ticketCount' => $limits[$id], 'visible' => $visibility[$id]];
                $orders[$id] = ['unused' => [], 'preparing' => [], 'ready' => [], 'picked_up' => []];
            }
            foreach ($this->query('SELECT * FROM order_states ORDER BY category_id, number')->fetchAll() as $row) {
                $id = $row['category_id'];
                if ($row['number'] > $limits[$id]) { continue; }
                $orders[$id][$row['state']][] = $row['state'] === 'unused'
                    ? ['number' => (int)$row['number'], 'queueOrder' => (int)$row['queue_order']] : $this->order($row);
            }
            foreach ($orders as &$group) {
                usort($group['unused'], fn($a, $b) => $a['queueOrder'] <=> $b['queueOrder']);
                $group['unused'] = array_column($group['unused'], 'number');
                usort($group['preparing'], fn($a, $b) => $a['preparedOrder'] <=> $b['preparedOrder']);
                usort($group['ready'], fn($a, $b) => $a['readyOrder'] <=> $b['readyOrder']);
                usort($group['picked_up'], fn($a, $b) => strcmp($a['pickedUpAt'] ?? '', $b['pickedUpAt'] ?? ''));
            }
            unset($group);
            return [
                'version' => 2, 'revision' => (int)$this->meta('state_revision', 0),
                'sequence' => (int)$this->meta('state_sequence', 0), 'updatedAt' => $this->meta('state_updated_at'),
                'pollingIntervalMs' => 1000, 'lastEventId' => $this->latestEventId(), 'categories' => $categories, 'orders' => $orders,
            ];
        }, false);
    }

    private function write(string $endpoint, array $input, callable $operation): array
    {
        $requestId = $input['requestId'] ?? null;
        $deviceId = $input['deviceId'] ?? 'unknown-device';
        if (!is_string($requestId) || strlen($requestId) < 8 || strlen($requestId) > 128) {
            throw new CafeApiError(400, 'INVALID_REQUEST_ID', 'requestIdが不正です。');
        }
        if (!is_string($deviceId) || strlen($deviceId) > 128) {
            throw new CafeApiError(400, 'INVALID_DEVICE_ID', 'deviceIdが不正です。');
        }
        $deviceId = $deviceId === '' ? 'unknown-device' : $deviceId;
        return $this->transaction(function () use ($input, $endpoint, $requestId, $deviceId, $operation) {
            // Deduplication is checked under the same write lock as the update.
            $stored = $this->query('SELECT * FROM api_requests WHERE request_id = ?', [$requestId])->fetch();
            if ($stored) {
                if ($stored['endpoint'] !== $endpoint || $stored['device_id'] !== $deviceId) {
                    throw new CafeApiError(409, 'REQUEST_ID_REUSED', '別の操作で使用済みのrequestIdです。');
                }
                return json_decode($stored['response_json'], true, 512, JSON_THROW_ON_ERROR);
            }
            $timestamp = self::now();
            $details = $operation($timestamp, $deviceId);
            $revision = $this->increment('state_revision');
            $this->setMeta('state_updated_at', $timestamp);
            $response = ['success' => true, 'requestId' => $requestId, 'stateRevision' => $revision] + $details;
            $this->query('INSERT INTO api_requests (request_id, endpoint, device_id, received_at, response_status, response_json) VALUES (?, ?, ?, ?, 200, ?)',
                [$requestId, $endpoint, $deviceId, $timestamp, json_encode($response, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)]);
            return $response;
        });
    }

    private function event(array $input, ?string $orderId, int $number, string $from, string $to, string $timestamp, string $device, int $revision, string $operation): int
    {
        $this->query('INSERT INTO state_events (request_id, order_id, category_id, number, from_state, to_state, occurred_at, device_id, revision, operation) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [$input['requestId'], $orderId, $input['categoryId'], $number, $from, $to, $timestamp, $device, $revision, $operation]);
        return (int)$this->db->lastInsertId();
    }

    public function transition(array $input): array
    {
        $category = self::category($input['categoryId'] ?? null);
        return $this->write('/api/transition', $input, function ($now, $device) use ($input, $category) {
            $id = $category['id'];
            $action = $input['action'] ?? '';
            if (!is_string($action)) { throw new CafeApiError(400, 'INVALID_ACTION', '状態変更操作が不正です。'); }
            if ($action === 'next_to_preparing') {
                $row = $this->query("SELECT * FROM order_states WHERE category_id = ? AND state = 'unused' AND number <= ? ORDER BY queue_order LIMIT 1",
                    [$id, (int)$this->meta('ticket_limit:' . $id, 25)])->fetch();
                if (!$row) { throw new CafeApiError(409, 'NO_UNUSED_NUMBER', '未使用番号がありません。'); }
                $expected = self::integer($input['expectedUnusedNumber'] ?? null, 1, self::MAX_TICKET_COUNT, 'INVALID_EXPECTED_UNUSED_NUMBER');
                $number = (int)$row['number'];
                if ($expected !== $number) { throw new CafeApiError(409, 'STALE_UNUSED_HEAD', '発券番号が別の端末で更新されています。'); }
                $orderId = self::uuid();
                $revision = (int)$row['revision'] + 1;
                $sequence = $this->increment('state_sequence');
                $from = 'unused';
                $to = 'preparing';
                $this->query("UPDATE order_states SET order_id = ?, state = 'preparing', revision = ?, queue_order = NULL, preparing_order = ?, completed_order = NULL, created_at = ?, preparing_at = ?, completed_at = NULL, picked_up_at = NULL, updated_at = ? WHERE category_id = ? AND number = ?",
                    [$orderId, $revision, $sequence, $now, $now, $now, $id, $number]);
            } else {
                if (!isset(self::TRANSITIONS[$action])) { throw new CafeApiError(400, 'INVALID_ACTION', '状態変更操作が不正です。'); }
                [$from, $to] = self::TRANSITIONS[$action];
                $number = self::integer($input['number'] ?? null, 1, self::MAX_TICKET_COUNT, 'INVALID_NUMBER');
                $row = $this->query('SELECT * FROM order_states WHERE category_id = ? AND number = ?', [$id, $number])->fetch();
                if (!$row) { throw new CafeApiError(400, 'INVALID_NUMBER', '設定された枚数の範囲内で指定してください。'); }
                if (!empty($input['orderId']) && $row['order_id'] !== $input['orderId']) {
                    throw new CafeApiError(409, 'STALE_ORDER', '注文が別の操作で更新されています。');
                }
                if (isset($input['revision']) && (int)$row['revision'] !== self::integer($input['revision'], 0, PHP_INT_MAX, 'INVALID_REVISION')) {
                    throw new CafeApiError(409, 'STALE_REVISION', '注文が別の操作で更新されています。');
                }
                if ($row['state'] !== $from) { throw new CafeApiError(409, 'INVALID_TRANSITION', '現在の状態ではこの操作を実行できません。'); }
                $orderId = $row['order_id'];
                $revision = (int)$row['revision'] + 1;
                $sequence = $this->increment('state_sequence');
                if ($to === 'ready') {
                    $this->query("UPDATE order_states SET state = 'ready', revision = ?, completed_order = ?, completed_at = ?, picked_up_at = NULL, updated_at = ? WHERE category_id = ? AND number = ?", [$revision, $sequence, $now, $now, $id, $number]);
                } elseif ($to === 'preparing') {
                    $this->query("UPDATE order_states SET state = 'preparing', revision = ?, preparing_order = ?, preparing_at = ?, completed_order = NULL, completed_at = NULL, picked_up_at = NULL, updated_at = ? WHERE category_id = ? AND number = ?", [$revision, $sequence, $now, $now, $id, $number]);
                } elseif ($to === 'unused') {
                    $queue = (int)$this->query("SELECT COALESCE(MIN(queue_order), 1) - 1 FROM order_states WHERE category_id = ? AND state = 'unused'", [$id])->fetchColumn();
                    $this->clearOrder($id, $number, $revision, $queue, $now);
                } else {
                    $this->query("UPDATE order_states SET state = 'picked_up', revision = ?, picked_up_at = ?, updated_at = ? WHERE category_id = ? AND number = ?", [$revision, $now, $now, $id, $number]);
                }
            }
            $event = $this->event($input, $orderId, $number, $from, $to, $now, $device, $revision, $action);
            return ['eventId' => $event, 'orderId' => $orderId, 'categoryId' => $id, 'number' => $number];
        });
    }

    private function clearOrder(string $id, int $number, int $revision, int $queue, string $now): void
    {
        $this->query("UPDATE order_states SET order_id = NULL, state = 'unused', revision = ?, queue_order = ?, preparing_order = NULL, completed_order = NULL, created_at = NULL, preparing_at = NULL, completed_at = NULL, picked_up_at = NULL, updated_at = ? WHERE category_id = ? AND number = ?", [$revision, $queue, $now, $id, $number]);
    }

    public function reset(array $input): array
    {
        return $this->write('/api/reset', $input, function ($now, $device) use ($input) {
            $last = null;
            foreach ($this->query('SELECT * FROM order_states ORDER BY category_id, number')->fetchAll() as $row) {
                $revision = (int)$row['revision'] + 1;
                if ($row['state'] !== 'unused') {
                    $last = $this->event(array_replace($input, ['categoryId' => $row['category_id']]), $row['order_id'], (int)$row['number'], $row['state'], 'unused', $now, $device, $revision, 'reset');
                }
                $this->clearOrder($row['category_id'], (int)$row['number'], $revision, (int)$row['number'], $now);
            }
            $this->setMeta('state_sequence', 0);
            return ['lastEventId' => $last];
        });
    }

    public function setTicketLimits(array $input): array
    {
        return $this->write('/api/ticket-limits', $input, function ($now, $device) use ($input) {
            if (!isset($input['limits']) || !is_array($input['limits']) || self::isList($input['limits'])) {
                throw new CafeApiError(400, 'INVALID_TICKET_LIMITS', 'カテゴリ別の枚数を指定してください。');
            }
            $limits = [];
            $previous = $this->settings('ticket_limit');
            $this->checkExpectedSettings($input, 'expectedLimits', $previous, false);
            foreach (self::CATEGORIES as $category) {
                $id = $category['id'];
                $limits[$id] = self::integer($input['limits'][$id] ?? null, 0, self::MAX_TICKET_COUNT, 'INVALID_TICKET_LIMIT');
                $active = $this->query("SELECT number FROM order_states WHERE category_id = ? AND number > ? AND state IN ('preparing', 'ready') LIMIT 1", [$id, $limits[$id]])->fetch();
                if ($active) { throw new CafeApiError(409, 'ACTIVE_NUMBER_EXCEEDS_LIMIT', $category['name'] . 'に準備中または完成の商品があるため、その枚数には変更できません。'); }
            }
            foreach ($limits as $id => $limit) {
                $this->ensureTicketNumbers($id, $limit, $now);
                $this->query("UPDATE order_states SET order_id = NULL, state = 'unused', queue_order = number, preparing_order = NULL, completed_order = NULL, created_at = NULL, preparing_at = NULL, completed_at = NULL, picked_up_at = NULL, updated_at = ? WHERE category_id = ? AND number > ?", [$now, $id, $limit]);
                $this->setMeta('ticket_limit:' . $id, $limit);
                $this->settingEvent($input, $id, 'ticket_limit', (string)$previous[$id], (string)$limit, $now, $device);
            }
            return ['limits' => $limits];
        });
    }

    private function settingEvent(array $input, string $id, string $key, string $before, string $after, string $now, string $device): void
    {
        if ($before === $after) { return; }
        $this->query('INSERT INTO settings_events (request_id, category_id, setting_key, previous_value, new_value, occurred_at, device_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [$input['requestId'], $id, $key, $before, $after, $now, $device]);
    }

    private function checkExpectedSettings(array $input, string $key, array $current, bool $boolean): void
    {
        // Older API clients may omit a baseline. Current UI clients always send
        // the values captured when the settings form was opened.
        if (!array_key_exists($key, $input)) { return; }
        if (!is_array($input[$key])) { throw new CafeApiError(400, 'INVALID_SETTINGS_BASELINE', '設定の確認情報が不正です。'); }
        foreach (self::CATEGORIES as $category) {
            $id = $category['id'];
            $value = $input[$key][$id] ?? null;
            if ($boolean) {
                if (!is_bool($value)) { throw new CafeApiError(400, 'INVALID_SETTINGS_BASELINE', '設定の確認情報が不正です。'); }
            } else {
                $value = self::integer($value, 0, self::MAX_TICKET_COUNT, 'INVALID_SETTINGS_BASELINE');
            }
            if ($value !== $current[$id]) {
                throw new CafeApiError(409, 'STALE_SETTINGS', 'ほかの端末で設定が変更されています。一度閉じて開き直し、最新の設定を確認してから保存してください。');
            }
        }
    }

    public function setCategoryVisibility(array $input): array
    {
        return $this->write('/api/category-visibility', $input, function ($now, $device) use ($input) {
            if (!isset($input['visibility']) || !is_array($input['visibility']) || self::isList($input['visibility'])) {
                throw new CafeApiError(400, 'INVALID_CATEGORY_VISIBILITIES', '商品種類の表示設定を指定してください。');
            }
            $visibility = [];
            $previous = $this->settings('category_visible');
            $this->checkExpectedSettings($input, 'expectedVisibility', $previous, true);
            foreach (self::CATEGORIES as $category) {
                $id = $category['id'];
                $value = $input['visibility'][$id] ?? null;
                if (!is_bool($value)) { throw new CafeApiError(400, 'INVALID_CATEGORY_VISIBILITY', '表示設定が不正です。'); }
                $visibility[$id] = $value;
            }
            if (!in_array(true, $visibility, true)) { throw new CafeApiError(400, 'AT_LEAST_ONE_CATEGORY_REQUIRED', '少なくとも1つの商品種類を表示してください。'); }
            foreach ($visibility as $id => $value) {
                $this->setMeta('category_visible:' . $id, $value ? '1' : '0');
                $this->settingEvent($input, $id, 'category_visible', $previous[$id] ? 'true' : 'false', $value ? 'true' : 'false', $now, $device);
            }
            return ['visibility' => $visibility];
        });
    }

    public function getEvents($after = 0, $limit = 100): array
    {
        $after = self::integer($after, 0, PHP_INT_MAX, 'INVALID_EVENT_CURSOR');
        $limit = max(1, min(500, self::integer($limit, 0, PHP_INT_MAX, 'INVALID_EVENT_LIMIT')));
        return $this->transaction(function () use ($after, $limit) {
            $rows = $this->query('SELECT * FROM state_events WHERE event_id > ? ORDER BY event_id LIMIT ?', [$after, $limit + 1])->fetchAll();
            $hasMore = count($rows) > $limit;
            $events = [];
            foreach (array_slice($rows, 0, $limit) as $row) {
                $category = self::category($row['category_id']);
                $events[] = [
                    'eventId' => (int)$row['event_id'], 'requestId' => $row['request_id'], 'orderId' => $row['order_id'],
                    'categoryId' => $category['id'], 'categoryName' => $category['name'], 'categoryClassName' => $category['className'],
                    'categoryColor' => $category['color'], 'categoryContrast' => $category['contrast'], 'categorySoft' => $category['soft'],
                    'number' => (int)$row['number'], 'fromState' => $row['from_state'], 'toState' => $row['to_state'],
                    'occurredAt' => $row['occurred_at'], 'deviceId' => $row['device_id'], 'revision' => (int)$row['revision'], 'operation' => $row['operation'],
                ];
            }
            return ['events' => $events, 'nextEventId' => $events ? $events[count($events) - 1]['eventId'] : $after, 'latestEventId' => $this->latestEventId(), 'hasMore' => $hasMore];
        }, false);
    }

    public function health(): array
    {
        return $this->transaction(function () {
            $count = (int)$this->query('SELECT COUNT(*) FROM order_states')->fetchColumn();
            foreach ($this->settings('ticket_limit') as $id => $limit) {
                $row = $this->query('SELECT COUNT(*) AS count, MAX(number) AS last FROM order_states WHERE category_id = ?', [$id])->fetch();
                if ((int)$row['count'] !== (int)$row['last'] || (int)$row['last'] > self::MAX_TICKET_COUNT || (int)$row['count'] < $limit) {
                    throw new RuntimeException('Category invariant failed: ' . $id);
                }
            }
            return ['ok' => true, 'database' => basename($this->databasePath), 'orderStateCount' => $count,
                'stateRevision' => (int)$this->meta('state_revision', 0), 'lastEventId' => $this->latestEventId(),
                'ticketLimits' => $this->settings('ticket_limit'), 'categoryVisibility' => $this->settings('category_visible'),
                'serverTime' => self::now(), 'backend' => 'php-sqlite-demo'];
        }, false);
    }
}
