ALTER TABLE posts ADD COLUMN account TEXT NOT NULL DEFAULT 'postrelay_demo';
ALTER TABLE posts ADD COLUMN media_key TEXT;
ALTER TABLE posts ADD COLUMN destinations TEXT NOT NULL DEFAULT '[]';
CREATE INDEX account_slots ON posts(account,scheduled_at);
ALTER TABLE activity_log ADD COLUMN account TEXT NOT NULL DEFAULT 'postrelay_demo';
DROP TRIGGER created;
DROP TRIGGER changed;
DROP TRIGGER removed;
CREATE TRIGGER created AFTER INSERT ON posts BEGIN
 INSERT INTO activity_log(post_id,at,status,account) VALUES(NEW.id,unixepoch(),NEW.status,NEW.account);
END;
CREATE TRIGGER changed AFTER UPDATE OF status ON posts BEGIN
 INSERT INTO activity_log(post_id,at,status,error,account) VALUES(NEW.id,unixepoch(),NEW.status,NEW.error,NEW.account);
END;
CREATE TRIGGER removed AFTER DELETE ON posts BEGIN
 INSERT INTO activity_log(post_id,at,status,account) VALUES(OLD.id,unixepoch(),'deleted',OLD.account);
 INSERT OR IGNORE INTO retired_media SELECT COALESCE(OLD.media_key,OLD.id) WHERE OLD.kind!='carousel';
END;

-- Each destination gets its own lifecycle in the original insert transaction.
-- Copies have no further destinations and reuse the original upload.
CREATE TRIGGER create_copies AFTER INSERT ON posts WHEN NEW.destinations!='[]' BEGIN
 INSERT INTO posts(id,account,media_key,kind,caption,status,scheduled_at,scenario,created_at,slides,batch_id)
 SELECT lower(hex(randomblob(16))),value,NEW.id,NEW.kind,NEW.caption,NEW.status,NEW.scheduled_at,NEW.scenario,NEW.created_at,NEW.slides,NEW.batch_id
 FROM json_each(NEW.destinations);
END;

DROP TRIGGER bulk_slot;
CREATE TRIGGER account_slot BEFORE INSERT ON posts WHEN NEW.batch_id IS NOT NULL BEGIN
 SELECT RAISE(ABORT,'bulk_slot_taken') WHERE NEW.scheduled_at<=unixepoch() OR EXISTS(
  SELECT 1 FROM posts WHERE account=NEW.account AND status IN ('scheduled','processing','published')
  AND scheduled_at BETWEEN NEW.scheduled_at AND NEW.scheduled_at+59
 );
END;
CREATE TRIGGER bulk_media BEFORE INSERT ON posts WHEN NEW.batch_id IS NOT NULL AND NEW.media_key IS NULL BEGIN
 SELECT RAISE(ABORT,'bulk_media_invalid') WHERE NEW.kind!='carousel' AND NOT EXISTS(
  SELECT 1 FROM uploads WHERE id=NEW.id AND state='ready' AND expires>unixepoch()
  AND (mime='image/jpeg')=(NEW.kind IN ('image','story_image'))
  AND (story_only=0 OR NEW.kind='story_image')
 );
 SELECT RAISE(ABORT,'bulk_media_invalid') WHERE EXISTS(
  SELECT 1 FROM json_each(NEW.slides) slide WHERE NOT EXISTS(
   SELECT 1 FROM uploads u WHERE u.id=slide.value->>'id'
   AND u.state='ready' AND expires>unixepoch() AND story_only=0
   AND (u.mime!='image/jpeg')=(slide.value->>'video')
  )
 );
END;

CREATE TRIGGER expire_media AFTER UPDATE OF delete_after ON posts
WHEN NEW.delete_after IS NULL AND OLD.delete_after IS NOT NULL BEGIN
 INSERT OR IGNORE INTO retired_media SELECT COALESCE(OLD.media_key,OLD.id) WHERE OLD.kind!='carousel';
 INSERT OR IGNORE INTO retired_media SELECT value->>'id' FROM json_each(OLD.slides);
END;
CREATE VIEW active_media AS
 SELECT COALESCE(media_key,id) AS id FROM posts
 WHERE kind!='carousel' AND (status!='published' OR delete_after IS NOT NULL)
 UNION ALL
 SELECT slide.value->>'id' FROM posts p,json_each(p.slides) slide
 WHERE p.kind='carousel' AND (p.status!='published' OR p.delete_after IS NOT NULL);
