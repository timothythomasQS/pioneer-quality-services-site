ALTER TABLE bids ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'approved' CHECK(approval_status IN ('pending','approved','rejected'));
ALTER TABLE bids ADD COLUMN reviewed_by TEXT REFERENCES users(id);
ALTER TABLE bids ADD COLUMN review_note TEXT;
ALTER TABLE bids ADD COLUMN reviewed_at TEXT;
CREATE TABLE tasks (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL,
 task_type TEXT NOT NULL, description TEXT NOT NULL, next_step TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
