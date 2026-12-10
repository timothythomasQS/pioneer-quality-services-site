PRAGMA foreign_keys = ON;
CREATE TABLE users (
 id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
 role TEXT NOT NULL DEFAULT 'employee' CHECK(role IN ('admin','employee')),
 active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE invitations (
 email TEXT PRIMARY KEY, invited_by TEXT NOT NULL REFERENCES users(id),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE sessions (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE bids (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL,
 client TEXT NOT NULL, work_type TEXT NOT NULL, description TEXT NOT NULL,
 submitted_date TEXT NOT NULL, award_date TEXT NOT NULL, next_step TEXT NOT NULL,
 next_step_date TEXT, amount REAL, status TEXT NOT NULL DEFAULT 'submitted'
 CHECK(status IN ('submitted','won','completed','lost','withdrawn')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX bids_owner ON bids(user_id);
CREATE TABLE bid_updates (
 id TEXT PRIMARY KEY, bid_id TEXT NOT NULL REFERENCES bids(id), actor_id TEXT NOT NULL REFERENCES users(id),
 status TEXT NOT NULL, note TEXT NOT NULL, next_step TEXT NOT NULL, next_step_date TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE activities (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), metric TEXT NOT NULL,
 title TEXT NOT NULL, description TEXT NOT NULL, activity_date TEXT NOT NULL, amount REAL NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX activities_owner ON activities(user_id);
CREATE TABLE goals (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL,
 due_date TEXT, next_step TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE notes (user_id TEXT PRIMARY KEY REFERENCES users(id), body TEXT NOT NULL);
CREATE TABLE redemptions (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), item_id TEXT NOT NULL,
 points INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'requested' CHECK(status IN ('requested','fulfilled')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX redemptions_owner ON redemptions(user_id);
