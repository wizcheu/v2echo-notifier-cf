ALTER TABLE notifier ADD COLUMN credential_alert_seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notifier ADD COLUMN credential_alert_active INTEGER NOT NULL DEFAULT 0 CHECK(credential_alert_active IN (0,1));

CREATE TABLE alert_channels (
  id INTEGER PRIMARY KEY CHECK(id=1),
  webhook_enabled INTEGER NOT NULL DEFAULT 0 CHECK(webhook_enabled IN (0,1)),
  telegram_enabled INTEGER NOT NULL DEFAULT 0 CHECK(telegram_enabled IN (0,1)),
  email_enabled INTEGER NOT NULL DEFAULT 0 CHECK(email_enabled IN (0,1)),
  webhook_use_proxy INTEGER NOT NULL DEFAULT 0 CHECK(webhook_use_proxy IN (0,1)),
  telegram_use_proxy INTEGER NOT NULL DEFAULT 0 CHECK(telegram_use_proxy IN (0,1)),
  email_use_proxy INTEGER NOT NULL DEFAULT 0 CHECK(email_use_proxy IN (0,1)),
  webhook_summary TEXT NOT NULL DEFAULT '',
  telegram_summary TEXT NOT NULL DEFAULT '',
  email_summary TEXT NOT NULL DEFAULT '',
  webhook_test_at INTEGER NOT NULL DEFAULT 0,
  telegram_test_at INTEGER NOT NULL DEFAULT 0,
  email_test_at INTEGER NOT NULL DEFAULT 0,
  payload TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL DEFAULT 0
);
INSERT INTO alert_channels(id) VALUES(1);

CREATE TABLE alert_dispatches (
  id TEXT PRIMARY KEY,
  notifier_id INTEGER NOT NULL,
  account_id INTEGER NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL CHECK(channel IN ('webhook','telegram','email')),
  alert_kind TEXT NOT NULL CHECK(alert_kind IN ('credentials')),
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','failed','expired','cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_error TEXT NOT NULL DEFAULT '',
  http_status INTEGER
);
CREATE INDEX alert_dispatches_due ON alert_dispatches(status, next_at);
CREATE INDEX alert_dispatches_account_created ON alert_dispatches(notifier_id, created_at DESC, id DESC);
CREATE INDEX alert_dispatches_channel_updated ON alert_dispatches(channel, updated_at DESC);
