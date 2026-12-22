CREATE TABLE IF NOT EXISTS room_access (
 rid INTEGER PRIMARY KEY, owner INTEGER NOT NULL, code TEXT NOT NULL UNIQUE,
 description TEXT NOT NULL, listed INTEGER NOT NULL CHECK(listed IN (0,1))
);
CREATE INDEX IF NOT EXISTS room_access_list ON room_access(listed,rid);
CREATE TABLE IF NOT EXISTS join_requests (
 rid INTEGER NOT NULL, uid INTEGER NOT NULL, token TEXT NOT NULL UNIQUE,
 name TEXT NOT NULL, note TEXT NOT NULL, status TEXT NOT NULL,
 updated INTEGER NOT NULL, unread INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(rid,uid)
);
CREATE INDEX IF NOT EXISTS request_inbox ON join_requests(rid,status,updated);
CREATE INDEX IF NOT EXISTS request_outbox ON join_requests(uid,unread,updated);
CREATE TRIGGER IF NOT EXISTS access_owner_changed AFTER UPDATE OF owner ON rooms
WHEN NEW.owner <> OLD.owner BEGIN
 DELETE FROM room_access WHERE rid=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS access_closed AFTER DELETE ON room_access BEGIN
 UPDATE join_requests SET status='closed',updated=unixepoch(),unread=1
 WHERE rid=OLD.rid AND status='pending';
END;
CREATE TRIGGER IF NOT EXISTS access_member_added AFTER INSERT ON members BEGIN
 UPDATE join_requests SET status='approved',updated=unixepoch(),unread=1
 WHERE rid=NEW.rid AND uid=NEW.uid AND status='pending';
END;
CREATE TRIGGER IF NOT EXISTS access_member_left AFTER DELETE ON members BEGIN
 UPDATE join_requests SET status='left',updated=unixepoch(),unread=0
 WHERE rid=OLD.rid AND uid=OLD.uid AND status='approved';
END;
