-- Keep receipts independent of posts so deleting a post cannot replay a batch.
CREATE TABLE bulk_receipts (
 id TEXT PRIMARY KEY,
 digest TEXT NOT NULL,
 created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
ALTER TABLE posts ADD COLUMN batch_id TEXT REFERENCES bulk_receipts(id);
ALTER TABLE uploads ADD COLUMN story_only INTEGER NOT NULL DEFAULT 0;

-- Runs in the batch transaction, including against earlier inserts in this batch.
CREATE TRIGGER bulk_slot BEFORE INSERT ON posts WHEN NEW.batch_id IS NOT NULL BEGIN
 SELECT RAISE(ABORT,'bulk_slot_taken') WHERE NEW.scheduled_at<=unixepoch() OR EXISTS(
  SELECT 1 FROM posts WHERE status IN ('scheduled','processing','published')
  AND scheduled_at BETWEEN NEW.scheduled_at AND NEW.scheduled_at+59
 );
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
CREATE TRIGGER consume_bulk_photo AFTER INSERT ON posts
WHEN NEW.batch_id IS NOT NULL AND NEW.kind IN ('image','story_image') BEGIN
 DELETE FROM uploads WHERE id=NEW.id;
END;
