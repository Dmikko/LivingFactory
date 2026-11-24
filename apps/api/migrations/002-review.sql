CREATE TABLE reviews (
 run_id TEXT NOT NULL, revision TEXT NOT NULL, status TEXT NOT NULL,
 base TEXT NOT NULL, target TEXT NOT NULL, tree TEXT NOT NULL,
 branch TEXT, commit_id TEXT, checks TEXT NOT NULL DEFAULT '[]',
 PRIMARY KEY(run_id, revision)
);
CREATE TABLE review_audit (
 id INTEGER PRIMARY KEY, run_id TEXT NOT NULL, revision TEXT NOT NULL,
 status TEXT NOT NULL, occurred TEXT NOT NULL, detail TEXT NOT NULL
);
CREATE INDEX audit_run ON review_audit(run_id,id);
PRAGMA user_version=2;
