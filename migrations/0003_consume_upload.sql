CREATE TRIGGER consume_upload AFTER INSERT ON posts WHEN NEW.kind='reel' BEGIN
 DELETE FROM uploads WHERE id=NEW.id;
END;
