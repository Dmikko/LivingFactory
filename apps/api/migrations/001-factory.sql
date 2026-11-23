CREATE TABLE snapshots (
  mode TEXT PRIMARY KEY CHECK(mode IN ('demo','live')),
  projection TEXT NOT NULL
);
CREATE TABLE events (
  mode TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  task_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  envelope TEXT NOT NULL,
  PRIMARY KEY(mode, sequence)
);
CREATE INDEX task_timeline ON events(mode,task_id,sequence);
PRAGMA user_version=1;
