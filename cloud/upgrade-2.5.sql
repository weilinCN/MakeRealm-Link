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
