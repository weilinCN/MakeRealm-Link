-- Apply before deploying MakeRealm Link 2.3 to an existing 2.x cloud database.
CREATE TABLE IF NOT EXISTS `user_avatars` (
	`uid` integer PRIMARY KEY NOT NULL,
	`avatar` integer NOT NULL
);
