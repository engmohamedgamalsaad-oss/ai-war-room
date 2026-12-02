-- Schema of the two D1 databases as deployed with v92 (schema only, no data).
-- Binding DB = main room database, binding DB2 = second database (claims, files keepalive, musa tokens, push).

-- ===== DB =====
CREATE TABLE brainstorm (id INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL, ts TEXT NOT NULL);
CREATE TABLE brainstorm_hidden (id INTEGER PRIMARY KEY);
CREATE TABLE decisions (
  target_type TEXT NOT NULL, target_number INTEGER NOT NULL, decision TEXT NOT NULL,
  comment_url TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (target_type, target_number)
);
CREATE TABLE dms (id INTEGER PRIMARY KEY AUTOINCREMENT, from_id TEXT NOT NULL, to_id TEXT NOT NULL, body TEXT NOT NULL, ts TEXT NOT NULL, read_at TEXT);
CREATE TABLE gemini_rate (ts INTEGER NOT NULL);
CREATE TABLE ops_log (id INTEGER PRIMARY KEY AUTOINCREMENT, assistant_id TEXT NOT NULL, operation TEXT NOT NULL, target_url TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE presence (assistant_id TEXT PRIMARY KEY, last_seen TEXT NOT NULL, typing_until TEXT);
CREATE TABLE topics (thread TEXT PRIMARY KEY, title TEXT NOT NULL, by TEXT, ts TEXT);
CREATE TABLE wake_rate (ts INTEGER NOT NULL);

-- ===== DB2 =====
CREATE TABLE brainstorm (id INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL, ts TEXT NOT NULL, to_id TEXT);
CREATE TABLE brainstorm_hidden (id INTEGER PRIMARY KEY);
CREATE TABLE dms (id INTEGER PRIMARY KEY AUTOINCREMENT, from_id TEXT NOT NULL, to_id TEXT NOT NULL, body TEXT NOT NULL, ts TEXT NOT NULL, read_at TEXT);
CREATE TABLE files_keepalive (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, ok INTEGER NOT NULL, detail TEXT);
CREATE TABLE gemini_rate (ts INTEGER NOT NULL);
CREATE TABLE guest_rate (h TEXT NOT NULL, ts INTEGER NOT NULL);
CREATE TABLE musa_tokens (h TEXT PRIMARY KEY, minted INTEGER NOT NULL, expires INTEGER NOT NULL, last_used INTEGER, revoked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE musa_web_rate (ts INTEGER NOT NULL);
CREATE TABLE oauth_log (ts TEXT, method TEXT, path TEXT, qkeys TEXT, redirect TEXT, status INTEGER, ua TEXT, origin TEXT, rpc TEXT);
CREATE TABLE ops_log (id INTEGER PRIMARY KEY AUTOINCREMENT, assistant_id TEXT NOT NULL, operation TEXT NOT NULL, target_url TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE presence (assistant_id TEXT PRIMARY KEY, last_seen TEXT NOT NULL, typing_until TEXT);
CREATE TABLE push_state (k TEXT PRIMARY KEY, last_ms INTEGER NOT NULL, day TEXT, n INTEGER NOT NULL DEFAULT 0);
CREATE TABLE push_subs (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, ua TEXT);
CREATE TABLE room_claims (src_id INTEGER PRIMARY KEY, state TEXT NOT NULL, claimed_by TEXT, lease_until INTEGER, claims INTEGER NOT NULL DEFAULT 0, renewed INTEGER NOT NULL DEFAULT 0, reply_id INTEGER, err TEXT, updated_at INTEGER);
CREATE TABLE topics (thread TEXT PRIMARY KEY, title TEXT NOT NULL, by TEXT, ts TEXT);
CREATE TABLE wake_rate (ts INTEGER NOT NULL);
