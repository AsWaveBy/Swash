-- Review credits. No draft or feedback is stored here. Times are UTC milliseconds.
-- One row per purchase or billing period.
CREATE TABLE grants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('pro', 'pack')),
  source TEXT NOT NULL UNIQUE,
  credits INTEGER NOT NULL CHECK (credits > 0),
  starts_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX grants_user ON grants (user_id, expires_at);

CREATE TABLE reviews (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  words INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('running', 'done', 'returned')),
  code TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER
) STRICT;
CREATE INDEX reviews_user ON reviews (user_id, started_at);

-- One row per credit in use. What is left is always counted from here, so it cannot drift.
CREATE TABLE spends (
  review_id TEXT NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
  n INTEGER NOT NULL,
  grant_id TEXT NOT NULL REFERENCES grants (id) ON DELETE CASCADE,
  PRIMARY KEY (review_id, n)
) STRICT, WITHOUT ROWID;
CREATE INDEX spends_grant ON spends (grant_id);
