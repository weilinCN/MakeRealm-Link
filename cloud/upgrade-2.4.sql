CREATE TABLE IF NOT EXISTS `account_recovery` (
	`uid` integer PRIMARY KEY NOT NULL,
	`digest` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `sessions_uid_expiry` ON `sessions` (`uid`,`expires`);
