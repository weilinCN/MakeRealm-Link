CREATE TABLE `limits` (
	`k` text PRIMARY KEY NOT NULL,
	`n` integer,
	`expires` integer
);
--> statement-breakpoint
CREATE INDEX `limit_time` ON `limits` (`expires`);--> statement-breakpoint
CREATE TABLE `members` (
	`rid` integer NOT NULL,
	`uid` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `member` ON `members` (`rid`,`uid`);--> statement-breakpoint
CREATE INDEX `mine` ON `members` (`uid`);--> statement-breakpoint
CREATE TABLE `messages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`rid` integer NOT NULL,
	`uid` integer NOT NULL,
	`text` text,
	`ai` integer,
	`nonce` text,
	`ts` integer,
	`reply` integer,
	`path` text,
	`name` text,
	`size` integer,
	`mime` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `dedup` ON `messages` (`rid`,`uid`,`nonce`);--> statement-breakpoint
CREATE INDEX `history` ON `messages` (`rid`,`id`);--> statement-breakpoint
CREATE INDEX `upload_owner` ON `messages` (`uid`);--> statement-breakpoint
CREATE TABLE `rooms` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text,
	`owner` integer,
	`invite` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rooms_invite_unique` ON `rooms` (`invite`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`token` text PRIMARY KEY NOT NULL,
	`uid` integer NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `expiry` ON `sessions` (`expires`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text NOT NULL,
	`canonical` text NOT NULL,
	`salt` text NOT NULL,
	`digest` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_canonical_unique` ON `users` (`canonical`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `user_avatars` (
	`uid` integer PRIMARY KEY NOT NULL,
	`avatar` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `account_recovery` (
	`uid` integer PRIMARY KEY NOT NULL,
	`digest` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `sessions_uid_expiry` ON `sessions` (`uid`,`expires`);
--> statement-breakpoint
CREATE TABLE `passkey_challenges` (
	`challenge` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`binding` text NOT NULL,
	`uid` integer,
	`handle` text,
	`factor` text,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `passkey_expiry` ON `passkey_challenges` (`expires`);--> statement-breakpoint
CREATE TABLE `session_info` (
	`token` text PRIMARY KEY NOT NULL,
	`id` text NOT NULL,
	`device` text NOT NULL,
	`created` integer NOT NULL,
	FOREIGN KEY (`token`) REFERENCES `sessions`(`token`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_info_id_unique` ON `session_info` (`id`);--> statement-breakpoint
CREATE TABLE `account_email` (
	`uid` integer PRIMARY KEY NOT NULL,
	`email` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_email_email_unique` ON `account_email` (`email`);--> statement-breakpoint
CREATE TABLE `account_otp` (
	`uid` integer NOT NULL,
	`purpose` text NOT NULL,
	`email` text NOT NULL,
	`digest` text NOT NULL,
	`expires` integer NOT NULL,
	`tries` integer NOT NULL,
	`bound` text NOT NULL,
	PRIMARY KEY(`uid`, `purpose`)
);
--> statement-breakpoint
CREATE TABLE `passkeys` (
	`id` text PRIMARY KEY NOT NULL,
	`uid` integer NOT NULL,
	`handle` text NOT NULL,
	`pub` text NOT NULL,
	`counter` integer NOT NULL,
	`created` integer NOT NULL,
	`last_used` integer
);
--> statement-breakpoint
CREATE INDEX `passkeys_uid` ON `passkeys` (`uid`);--> statement-breakpoint
CREATE TABLE `account_totp` (
	`uid` integer PRIMARY KEY NOT NULL,
	`secret` text NOT NULL,
	`enabled` integer NOT NULL,
	`step` integer NOT NULL,
	`expires` integer NOT NULL,
	`bound` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `rooms` ADD `key_id` text;
--> statement-breakpoint
INSERT OR IGNORE INTO session_info(token,id,device,created) SELECT token, lower(hex(randomblob(16))), '既有设备', 0 FROM sessions;
--> statement-breakpoint
CREATE TABLE `chatgpt_links` (
	`subject` text PRIMARY KEY NOT NULL,
	`uid` integer NOT NULL,
	`created` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `chatgpt_links_uid_unique` ON `chatgpt_links` (`uid`);
--> statement-breakpoint
CREATE TABLE `user_portraits` (
	`uid` integer PRIMARY KEY NOT NULL,
	`data` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `user_profiles` (
	`uid` integer PRIMARY KEY NOT NULL,
	`display_name` text NOT NULL,
	`portrait` text NOT NULL,
	`revision` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS agent_policy (
  rid INTEGER PRIMARY KEY,
  policy TEXT NOT NULL CHECK(policy IN ('off','mention','context'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS room_agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rid INTEGER NOT NULL,
  owner INTEGER NOT NULL,
  device TEXT NOT NULL,
  name TEXT NOT NULL,
  provider TEXT NOT NULL CHECK(provider IN ('codex','openai','deepseek','paired')),
  UNIQUE (rid,owner,device,name,provider)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS message_agents (
  rid INTEGER NOT NULL,
  uid INTEGER NOT NULL,
  nonce TEXT NOT NULL,
  agentId INTEGER,
  agentName TEXT,
  agentProvider TEXT,
  mentionId INTEGER,
  mentionName TEXT,
  PRIMARY KEY (rid,uid,nonce),
  CHECK ((agentId IS NULL) <> (mentionId IS NULL))
);
--> statement-breakpoint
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
