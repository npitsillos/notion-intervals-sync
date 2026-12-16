-- One row per Notion connection (a user installing the integration in a workspace).
CREATE TABLE IF NOT EXISTS users (
  id                    TEXT PRIMARY KEY,          -- random id, also the session subject
  notion_bot_id         TEXT NOT NULL UNIQUE,      -- unique per Notion connection
  notion_workspace_id   TEXT NOT NULL,
  notion_workspace_name TEXT,
  notion_access_token   TEXT NOT NULL,             -- encrypted (AES-GCM)
  notion_refresh_token  TEXT,                      -- encrypted
  notion_database_id    TEXT,                      -- sync scope: duplicated template page (or a Sessions db)
  notion_data_source_id TEXT,                      -- a Sessions table seen at connect time
  intervals_athlete_id  TEXT,
  intervals_athlete_name TEXT,
  intervals_token       TEXT,                      -- encrypted
  intervals_status      TEXT NOT NULL DEFAULT 'disconnected', -- connected | disconnected | expired
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_users_workspace ON users (notion_workspace_id);
