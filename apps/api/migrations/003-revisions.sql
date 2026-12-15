CREATE TABLE revisions (
 revision TEXT PRIMARY KEY, task_id TEXT NOT NULL, run_id TEXT NOT NULL,
 parent TEXT REFERENCES revisions(revision), source_commit TEXT NOT NULL,
 snapshot TEXT NOT NULL, created TEXT NOT NULL
);
CREATE INDEX revisions_by_task ON revisions(task_id, created);
PRAGMA user_version=3;
