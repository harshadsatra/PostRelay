ALTER TABLE posts ADD COLUMN kind TEXT NOT NULL DEFAULT 'image';
ALTER TABLE posts ADD COLUMN poll_at INTEGER;
CREATE TABLE uploads (
 id TEXT PRIMARY KEY, handle TEXT NOT NULL, bytes INTEGER NOT NULL,
 mime TEXT NOT NULL, expires INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'open'
);
CREATE INDEX uploads_expiry ON uploads(expires);
CREATE TABLE parts (
 id TEXT REFERENCES uploads(id) ON DELETE CASCADE,
 partNumber INTEGER, etag TEXT NOT NULL, digest TEXT NOT NULL,
 PRIMARY KEY(id,partNumber)
);
