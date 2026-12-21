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
