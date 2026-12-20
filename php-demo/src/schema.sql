CREATE TABLE IF NOT EXISTS system_meta (
key TEXT PRIMARY KEY,
value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS order_states (
category_id TEXT NOT NULL,
number INTEGER NOT NULL CHECK (number BETWEEN 1 AND 45),
order_id TEXT,
state TEXT NOT NULL CHECK (state IN ('unused', 'preparing', 'ready', 'picked_up')),
revision INTEGER NOT NULL DEFAULT 0,
queue_order INTEGER,
preparing_order INTEGER,
completed_order INTEGER,
created_at TEXT,
preparing_at TEXT,
completed_at TEXT,
picked_up_at TEXT,
updated_at TEXT NOT NULL,
PRIMARY KEY (category_id, number)
);

CREATE INDEX IF NOT EXISTS order_states_status_index
ON order_states (state, category_id);

CREATE TABLE IF NOT EXISTS state_events (
event_id INTEGER PRIMARY KEY AUTOINCREMENT,
request_id TEXT NOT NULL,
order_id TEXT,
category_id TEXT NOT NULL,
number INTEGER NOT NULL,
from_state TEXT NOT NULL,
to_state TEXT NOT NULL,
occurred_at TEXT NOT NULL,
device_id TEXT NOT NULL,
revision INTEGER NOT NULL,
operation TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS state_events_after_index
ON state_events (event_id);

CREATE INDEX IF NOT EXISTS state_events_order_index
ON state_events (order_id, event_id);

CREATE TABLE IF NOT EXISTS api_requests (
request_id TEXT PRIMARY KEY,
endpoint TEXT NOT NULL,
device_id TEXT NOT NULL,
received_at TEXT NOT NULL,
response_status INTEGER NOT NULL,
response_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings_events (
settings_event_id INTEGER PRIMARY KEY AUTOINCREMENT,
request_id TEXT NOT NULL,
category_id TEXT NOT NULL,
setting_key TEXT NOT NULL,
previous_value TEXT NOT NULL,
new_value TEXT NOT NULL,
occurred_at TEXT NOT NULL,
device_id TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS settings_events_request_index
ON settings_events (request_id);
