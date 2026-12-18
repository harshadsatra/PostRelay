CREATE TABLE posts (
 id TEXT PRIMARY KEY, caption TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('draft','scheduled','processing','published','failed','needs_review')),
 created_at INTEGER NOT NULL, scheduled_at INTEGER, published_at INTEGER,
 revision INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
 scenario TEXT NOT NULL, error TEXT, lease_until INTEGER, container_id TEXT, ig_media_id TEXT UNIQUE,
 delete_after INTEGER
);
CREATE INDEX due ON posts(status,scheduled_at);
CREATE TABLE activity_log(id INTEGER PRIMARY KEY, post_id TEXT, at INTEGER, status TEXT, error TEXT);
CREATE TRIGGER created AFTER INSERT ON posts BEGIN
 INSERT INTO activity_log(post_id,at,status) VALUES(NEW.id,unixepoch(),NEW.status);
END;
CREATE TRIGGER changed AFTER UPDATE OF status ON posts BEGIN
 INSERT INTO activity_log(post_id,at,status,error) VALUES(NEW.id,unixepoch(),NEW.status,NEW.error);
END;
CREATE TRIGGER removed AFTER DELETE ON posts BEGIN
 INSERT INTO activity_log(post_id,at,status) VALUES(OLD.id,unixepoch(),'deleted');
END;
