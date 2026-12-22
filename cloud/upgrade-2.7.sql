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
