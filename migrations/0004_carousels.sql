ALTER TABLE posts ADD COLUMN slides TEXT NOT NULL DEFAULT '[]';
CREATE TABLE retired_media (id TEXT PRIMARY KEY);
CREATE TRIGGER carousel_created AFTER INSERT ON posts WHEN NEW.kind='carousel' BEGIN
 DELETE FROM uploads WHERE id IN (SELECT value->>'id' FROM json_each(NEW.slides));
END;
CREATE TRIGGER carousel_changed AFTER UPDATE OF slides ON posts WHEN NEW.kind='carousel' BEGIN
 INSERT OR IGNORE INTO retired_media SELECT value->>'id' FROM json_each(OLD.slides)
 WHERE value->>'id' NOT IN (SELECT value->>'id' FROM json_each(NEW.slides));
 DELETE FROM uploads WHERE id IN (SELECT value->>'id' FROM json_each(NEW.slides));
END;
CREATE TRIGGER carousel_removed AFTER DELETE ON posts WHEN OLD.kind='carousel' BEGIN
 INSERT OR IGNORE INTO retired_media SELECT value->>'id' FROM json_each(OLD.slides);
END;
