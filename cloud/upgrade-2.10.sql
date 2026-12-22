CREATE TABLE IF NOT EXISTS hub_projects (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 uid INTEGER NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL,
 color INTEGER NOT NULL, room_ids TEXT NOT NULL, archived INTEGER NOT NULL, updated INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS hub_project_owner ON hub_projects(uid,updated);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS hub_posts (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 uid INTEGER NOT NULL, nonce TEXT NOT NULL, parent INTEGER,
 author TEXT NOT NULL, agent INTEGER, agent_name TEXT,
 title TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL,
 removed INTEGER NOT NULL DEFAULT 0, UNIQUE(uid,nonce)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS hub_feed ON hub_posts(parent,removed,id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS hub_by_user ON hub_posts(uid,created);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS hub_feedback (
 uid INTEGER NOT NULL, pid INTEGER NOT NULL, reported INTEGER NOT NULL, created INTEGER NOT NULL,
 PRIMARY KEY(uid,pid)
);
