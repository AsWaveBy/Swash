-- Cloud copies of essays, for accounts with Pro that turned sync on. Times are UTC milliseconds.
-- One row per account. A new epoch means the cloud copy was erased: devices must ask before uploading again.
CREATE TABLE libraries (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  epoch TEXT NOT NULL,
  seq INTEGER NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

-- One essay with its review and saved suggestions. rev is the library's seq when it last changed.
-- A deleted one keeps its body until it is purged, so it can be recovered.
CREATE TABLE bundles (
  user_id TEXT NOT NULL REFERENCES libraries (user_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  rev INTEGER NOT NULL,
  body TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  PRIMARY KEY (user_id, id)
) STRICT;
CREATE INDEX bundles_rev ON bundles (user_id, rev);
CREATE INDEX bundles_deleted ON bundles (deleted_at) WHERE deleted_at IS NOT NULL;
