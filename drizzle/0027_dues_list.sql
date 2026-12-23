-- Add ordinary membership dues without changing prepaid or sponsor records.
-- SQLite CHECK constraints require rebuilding these two small list tables.
CREATE TABLE ledger_list_state_new (
  kind TEXT PRIMARY KEY NOT NULL CHECK (kind IN ('dues','prepaid','sponsors')),
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  version INTEGER NOT NULL DEFAULT 0 CHECK (typeof(version)='integer' AND version>=0),
  updated_at TEXT
);
INSERT INTO ledger_list_state_new(kind,payload,version,updated_at)
SELECT kind,payload,version,updated_at FROM ledger_list_state;
INSERT INTO ledger_list_state_new(kind,payload,version,updated_at)
VALUES ('dues','{"entries":[]}',0,NULL);
DROP TABLE ledger_list_state;
ALTER TABLE ledger_list_state_new RENAME TO ledger_list_state;

CREATE TABLE ledger_list_revisions_new (
  kind TEXT NOT NULL CHECK (kind IN ('dues','prepaid','sponsors')),
  operation TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (typeof(version)='integer' AND version>0),
  request_payload TEXT NOT NULL CHECK (json_valid(request_payload)),
  previous_snapshot TEXT NOT NULL CHECK (json_valid(previous_snapshot)),
  new_snapshot TEXT NOT NULL CHECK (json_valid(new_snapshot)),
  created_at TEXT NOT NULL,
  PRIMARY KEY (kind,operation),
  UNIQUE (kind,version)
);
INSERT INTO ledger_list_revisions_new(kind,operation,version,request_payload,previous_snapshot,new_snapshot,created_at)
SELECT kind,operation,version,request_payload,previous_snapshot,new_snapshot,created_at FROM ledger_list_revisions;
DROP TABLE ledger_list_revisions;
ALTER TABLE ledger_list_revisions_new RENAME TO ledger_list_revisions;
