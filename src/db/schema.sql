-- 每個伺服器的設定：只有在 booking_channel_id 頻道才能使用 /book，
-- 媒合成功的行程會同步到 bulletin_channel_id。
CREATE TABLE IF NOT EXISTS guild_settings (
  guild_id            TEXT PRIMARY KEY,
  booking_channel_id  TEXT,
  bulletin_channel_id TEXT
);

-- 可預約 / 可接單的身分組（可設定多個）。role_type: 'booker' | 'taker'
CREATE TABLE IF NOT EXISTS guild_roles (
  guild_id  TEXT NOT NULL,
  role_type TEXT NOT NULL CHECK (role_type IN ('booker', 'taker')),
  role_id   TEXT NOT NULL,
  PRIMARY KEY (guild_id, role_type, role_id)
);

-- 預約單。start_ts 為毫秒時間戳（絕對時間，顯示一律轉台灣時間）。
-- status: open 待接單 / matched 已媒合 / done 媒合後時間已過 / cancelled 已取消 / expired 逾時無人接單
CREATE TABLE IF NOT EXISTS orders (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  channel_id   TEXT NOT NULL,
  message_id   TEXT,
  booker_id    TEXT NOT NULL,
  taker_id     TEXT,
  start_ts     INTEGER NOT NULL,
  map_name     TEXT NOT NULL,
  channel_info TEXT,             -- 遊戲頻道，NULL = 待確認
  note         TEXT,
  status       TEXT NOT NULL DEFAULT 'open',
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_status_start ON orders (status, start_ts);
CREATE INDEX IF NOT EXISTS idx_orders_guild_start ON orders (guild_id, start_ts);

-- 佈告欄：哪一則 Discord 訊息代表哪個伺服器的哪一週（週二起算，台灣時間）。
CREATE TABLE IF NOT EXISTS bulletin_messages (
  guild_id        TEXT NOT NULL,
  week_start_date TEXT NOT NULL,  -- YYYY-MM-DD，該週的週二
  channel_id      TEXT NOT NULL,
  message_id      TEXT NOT NULL,
  PRIMARY KEY (guild_id, week_start_date)
);
