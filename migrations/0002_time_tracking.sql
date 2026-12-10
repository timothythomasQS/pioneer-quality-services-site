CREATE TABLE IF NOT EXISTS time_entries (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
 quest TEXT NOT NULL, description TEXT NOT NULL,
 started_at INTEGER NOT NULL, ended_at INTEGER,
 CHECK(ended_at IS NULL OR ended_at >= started_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_clock ON time_entries(user_id) WHERE ended_at IS NULL;
CREATE TABLE IF NOT EXISTS time_requests (
 id TEXT PRIMARY KEY, entry_id TEXT NOT NULL REFERENCES time_entries(id),
 user_id TEXT NOT NULL REFERENCES users(id), reason TEXT NOT NULL,
 original_start INTEGER NOT NULL, original_end INTEGER NOT NULL,
 requested_start INTEGER NOT NULL, requested_end INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 reviewer_id TEXT REFERENCES users(id), reviewed_at INTEGER,
 created_at INTEGER NOT NULL, CHECK(requested_end >= requested_start)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_time_request ON time_requests(entry_id) WHERE status='pending';
