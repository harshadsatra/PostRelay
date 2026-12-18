-- Story videos use the same staged upload lifecycle as Reels.
CREATE TRIGGER consume_story_video AFTER INSERT ON posts WHEN NEW.kind='story_video' BEGIN
 DELETE FROM uploads WHERE id=NEW.id;
END;
