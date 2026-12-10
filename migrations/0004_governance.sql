CREATE TABLE admin_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id TEXT NOT NULL REFERENCES users(id),
 actor_name TEXT NOT NULL, action TEXT NOT NULL, details TEXT NOT NULL,
 outcome TEXT NOT NULL DEFAULT 'started', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE list_options (
 list_name TEXT NOT NULL, value TEXT NOT NULL, label TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
 PRIMARY KEY(list_name,value)
);
INSERT INTO list_options(list_name,value,label) VALUES
 ('task_types','General work','General work'),('task_types','Client follow-up','Client follow-up'),
 ('task_types','Site visit','Site visit'),('task_types','Training','Training'),
 ('task_types','Administration','Administration'),('task_types','Other','Other'),('task_types','bid','Bid'),
 ('work_types','Commercial cleaning','Commercial cleaning'),('work_types','Floor care','Floor care'),
 ('work_types','Facility maintenance','Facility maintenance'),('work_types','Striping & pavement','Striping & pavement'),
 ('work_types','Construction cleanup','Construction cleanup'),('work_types','Other','Other');
ALTER TABLE tasks ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'approved';
ALTER TABLE time_entries ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'approved';
ALTER TABLE activities ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'approved';
CREATE TABLE work_reviews (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, record_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id),
 submitted_by TEXT NOT NULL REFERENCES users(id), details TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
 reviewed_by TEXT REFERENCES users(id), review_note TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 reviewed_at TEXT
);
CREATE UNIQUE INDEX one_pending_work_review ON work_reviews(kind,record_id) WHERE status='pending';
ALTER TABLE goals ADD COLUMN metric TEXT;
ALTER TABLE goals ADD COLUMN target REAL;
ALTER TABLE goals ADD COLUMN baseline REAL NOT NULL DEFAULT 0;
CREATE TABLE hub_settings (section TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(section,id));
ALTER TABLE redemptions ADD COLUMN item_name TEXT;
ALTER TABLE redemptions ADD COLUMN item_cost REAL;
ALTER TABLE time_requests ADD COLUMN submitted_by TEXT REFERENCES users(id);
