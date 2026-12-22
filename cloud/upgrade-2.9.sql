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
