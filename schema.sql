CREATE TABLE IF NOT EXISTS bots (
 id TEXT PRIMARY KEY, owner INTEGER NOT NULL, username TEXT NOT NULL, profile TEXT NOT NULL DEFAULT '{}',
 last_update INTEGER DEFAULT -1
);
CREATE INDEX IF NOT EXISTS by_owner ON bots(owner);
CREATE TABLE IF NOT EXISTS feeds (
 id TEXT PRIMARY KEY, bot TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
 config TEXT NOT NULL, due INTEGER, last_ok INTEGER, job TEXT, lease INTEGER DEFAULT 0, version INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS by_bot ON feeds(bot);
CREATE INDEX IF NOT EXISTS due_feed ON feeds(due);
CREATE TABLE IF NOT EXISTS papers (
 id INTEGER PRIMARY KEY, feed TEXT NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,
 created INTEGER NOT NULL, title TEXT NOT NULL, url TEXT, source TEXT, abstract TEXT, state TEXT DEFAULT 'new'
);
CREATE INDEX IF NOT EXISTS pending ON papers(feed,state,created,id);
CREATE TABLE IF NOT EXISTS aliases (
 feed TEXT, alias TEXT, paper INTEGER REFERENCES papers(id) ON DELETE CASCADE,
 PRIMARY KEY(feed,alias)
);
CREATE INDEX IF NOT EXISTS linked ON aliases(paper);

-- No account data or prompts are stored in the shared rate limit window.
CREATE TABLE IF NOT EXISTS ai_cooldowns (
 fingerprint TEXT PRIMARY KEY, expires INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS continuations (
 feed TEXT NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,
 kind TEXT NOT NULL, nonce TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL,
 payload TEXT NOT NULL, PRIMARY KEY(feed,kind)
);
CREATE INDEX IF NOT EXISTS continuation_expiry ON continuations(expires);
CREATE TABLE IF NOT EXISTS search_keys (
 feed TEXT NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,
 session TEXT NOT NULL, alias TEXT NOT NULL, expires INTEGER NOT NULL,
 PRIMARY KEY(feed,session,alias)
);
CREATE INDEX IF NOT EXISTS search_expiry ON search_keys(expires);
CREATE INDEX IF NOT EXISTS compact_papers ON papers(state,id) WHERE state='sent' AND (abstract<>'' OR title<>'');

CREATE TABLE IF NOT EXISTS article_features (
 paper INTEGER PRIMARY KEY REFERENCES papers(id) ON DELETE CASCADE,
 meta TEXT NOT NULL
);

-- Shared across all bots and Worker instances of this deployment.
CREATE TABLE IF NOT EXISTS arxiv_gate (
 id INTEGER PRIMARY KEY CHECK(id=1), owner TEXT NOT NULL, until_ms INTEGER NOT NULL
);

-- Channel grants are never inherited by personal feeds. Changing a grant
-- rotates its revision so pending actions cannot reuse former privileges.
CREATE TABLE IF NOT EXISTS team_members (
 feed TEXT NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,
 actor INTEGER NOT NULL, rights INTEGER NOT NULL, revision TEXT NOT NULL UNIQUE,
 PRIMARY KEY(feed,actor)
);
CREATE INDEX IF NOT EXISTS team_actor ON team_members(actor);
CREATE TABLE IF NOT EXISTS team_invites (
 feed TEXT NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,
 actor INTEGER NOT NULL, rights INTEGER NOT NULL, digest TEXT NOT NULL UNIQUE,
 expires INTEGER NOT NULL, PRIMARY KEY(feed,actor)
);
CREATE TABLE IF NOT EXISTS team_sessions (
 actor INTEGER PRIMARY KEY, feed TEXT NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,
 revision TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL, last_update INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS team_log (
 id INTEGER PRIMARY KEY, feed TEXT NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,
 actor INTEGER NOT NULL, at INTEGER NOT NULL, action TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS team_history ON team_log(feed,id);

-- HMAC fingerprints only. Anonymous E-utilities traffic uses one shared row.
CREATE TABLE IF NOT EXISTS ncbi_gate (
 bucket TEXT PRIMARY KEY, next_ms INTEGER NOT NULL, blocked_ms INTEGER NOT NULL DEFAULT 0
);

-- Per-bot daily counters only. No prompts, keys, article IDs or account IDs.
CREATE TABLE IF NOT EXISTS ai_usage (
 bot TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
 day TEXT NOT NULL, provider TEXT NOT NULL, calls INTEGER DEFAULT 0,
 failures INTEGER DEFAULT 0, backups INTEGER DEFAULT 0, reviews INTEGER DEFAULT 0,
 input INTEGER DEFAULT 0, output INTEGER DEFAULT 0, unmetered INTEGER DEFAULT 0,
 PRIMARY KEY(bot,day,provider)
);
CREATE INDEX IF NOT EXISTS usage_cleanup ON ai_usage(day);
