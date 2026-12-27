-- Sway: people, their sessions and saved lists (Cloudflare D1). Rooms live in their own storage (src/room.js).
CREATE TABLE IF NOT EXISTS users (
  id       TEXT PRIMARY KEY,
  name     TEXT NOT NULL DEFAULT '',     -- the name shown in rooms
  login    TEXT UNIQUE,                  -- NULL until they make an account
  salt     TEXT, pass TEXT, recovery TEXT,
  remember INTEGER NOT NULL DEFAULT 0,   -- 1 once they said yes to being remembered on a device
  created  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  hash    TEXT PRIMARY KEY,              -- a keyed hash of the cookie, never the cookie itself
  user    TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user);
CREATE TABLE IF NOT EXISTS lists (
  id      TEXT PRIMARY KEY,
  user    TEXT NOT NULL,
  name    TEXT NOT NULL,
  items   TEXT NOT NULL,                 -- JSON: [{ text, about?, w?, link?, img? }]; img is a picture on the account's shelf (src/room.js)
  updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS lists_user ON lists (user);
CREATE TABLE IF NOT EXISTS list_wins (list TEXT PRIMARY KEY, won TEXT NOT NULL);     -- what won the last time a saved list was spun
CREATE TABLE IF NOT EXISTS visits (      -- rooms a remembered person has opened, for "Recent wheels"
  user TEXT NOT NULL, room TEXT NOT NULL, title TEXT NOT NULL, ts INTEGER NOT NULL,
  PRIMARY KEY (user, room)
);
CREATE TABLE IF NOT EXISTS hits (        -- rate limits: keyed hashes, cleared after an hour or so
  who TEXT NOT NULL, ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS hits_who ON hits (who, ts);
CREATE TABLE IF NOT EXISTS friends (     -- one row for each side; the states are explained in src/friends.js
  who TEXT NOT NULL, whom TEXT NOT NULL, state TEXT NOT NULL, ts INTEGER NOT NULL,
  PRIMARY KEY (who, whom)
);
CREATE INDEX IF NOT EXISTS friends_whom ON friends (whom);
CREATE TABLE IF NOT EXISTS circles (     -- a group: one person's own list of friends to start a wheel with
  id TEXT PRIMARY KEY, user TEXT NOT NULL, name TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS circles_user ON circles (user);
CREATE TABLE IF NOT EXISTS circle_people (circle TEXT NOT NULL, who TEXT NOT NULL, PRIMARY KEY (circle, who));
CREATE INDEX IF NOT EXISTS circle_people_who ON circle_people (who);
CREATE TABLE IF NOT EXISTS past (        -- wheels an account has spun: one row per person and wheel, kept a year
  user TEXT NOT NULL, room TEXT NOT NULL, title TEXT NOT NULL, won TEXT NOT NULL, ts INTEGER NOT NULL,
  PRIMARY KEY (user, room)
);
CREATE INDEX IF NOT EXISTS past_room ON past (room);
CREATE TABLE IF NOT EXISTS prefs (user TEXT PRIMARY KEY, start TEXT NOT NULL);     -- JSON: the settings their new wheels start with
CREATE TABLE IF NOT EXISTS friend_links (code TEXT PRIMARY KEY, user TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS invites (     -- a friend asked someone to a wheel; gone once they open it, say no, or 30 days pass
  user TEXT NOT NULL, room TEXT NOT NULL, "by" TEXT NOT NULL, title TEXT NOT NULL, ts INTEGER NOT NULL,
  PRIMARY KEY (user, room)
);
-- The feedback module's tables (src/feedback.js). guest: sent without an account.
CREATE TABLE IF NOT EXISTS feedback (    -- quiet: private, for its writer and the maker; waiting: a guest's, not let in yet
  id TEXT PRIMARY KEY, user TEXT NOT NULL, guest INTEGER NOT NULL DEFAULT 0, tags TEXT NOT NULL, text TEXT NOT NULL,
  quiet INTEGER NOT NULL DEFAULT 0, waiting INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'unreviewed', reply TEXT NOT NULL DEFAULT '', ts INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS feedback_votes (post TEXT NOT NULL, user TEXT NOT NULL, v INTEGER NOT NULL, guest INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (post, user));
-- How the maker arranges the posts. under: the post it was merged into, or added to by its writer; its words and votes stay its own, so it can be taken out again.
CREATE TABLE IF NOT EXISTS feedback_desk (post TEXT PRIMARY KEY, pinned INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, topic TEXT NOT NULL DEFAULT '', under TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS feedback_desk_under ON feedback_desk (under);
CREATE TABLE IF NOT EXISTS feedback_hits (who TEXT NOT NULL, ts INTEGER NOT NULL);     -- its limits: scrambled addresses and account ids, for a day
CREATE INDEX IF NOT EXISTS feedback_hits_who ON feedback_hits (who, ts);
-- Every post's number, counted up and never used twice. The second line gives one to any post that has none yet, oldest first.
CREATE TABLE IF NOT EXISTS feedback_no (n INTEGER PRIMARY KEY AUTOINCREMENT, post TEXT NOT NULL UNIQUE);
INSERT INTO feedback_no (post) SELECT id FROM feedback WHERE id NOT IN (SELECT post FROM feedback_no) ORDER BY ts, rowid;
-- What the admin did, so it can be undone. was and set: the values before and after, as JSON; never anyone's words but the admin's own answers.
CREATE TABLE IF NOT EXISTS feedback_log (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, post TEXT NOT NULL, n INTEGER, kind TEXT NOT NULL, was TEXT NOT NULL, "set" TEXT NOT NULL, undone INTEGER NOT NULL DEFAULT 0);
-- What a post said before the admin changed its words, for the admin only. Goes when the post goes.
CREATE TABLE IF NOT EXISTS feedback_versions (id TEXT PRIMARY KEY, post TEXT NOT NULL, ts INTEGER NOT NULL, text TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS feedback_versions_post ON feedback_versions (post);
-- The posts the admin wrote to stand for several others.
CREATE TABLE IF NOT EXISTS feedback_made (post TEXT PRIMARY KEY);
-- The settings as JSON (src/settings.js), and where the feedback went if it moved to a hub.
CREATE TABLE IF NOT EXISTS feedback_settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
-- The hubs the admin let in: a scrambled form of each one's key, its address, and which admin allowed it.
CREATE TABLE IF NOT EXISTS feedback_keys (hash TEXT PRIMARY KEY, hub TEXT NOT NULL, user TEXT NOT NULL, ts INTEGER NOT NULL);
-- Only for the optional github.js: which issue is a post's copy. Stays empty without it.
CREATE TABLE IF NOT EXISTS feedback_github (post TEXT PRIMARY KEY, issue INTEGER NOT NULL, seen TEXT NOT NULL, ts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tally (day INTEGER PRIMARY KEY, people INTEGER NOT NULL DEFAULT 0, wheels INTEGER NOT NULL DEFAULT 0);      -- how many new ones a day, only the numbers
CREATE TABLE IF NOT EXISTS owners (user TEXT PRIMARY KEY);      -- who answers feedback; put there by hand (DEPLOY.md)
