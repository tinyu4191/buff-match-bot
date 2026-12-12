import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.DB_PATH || path.join(__dirname, '..', '..', 'data.sqlite');

export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf-8'));

// ---------- guild settings / roles ----------

export function getGuildSettings(guildId) {
  return db.prepare(`SELECT * FROM guild_settings WHERE guild_id = ?`).get(guildId) ?? {
    guild_id: guildId,
    booking_channel_id: null,
    bulletin_channel_id: null,
  };
}

export function setGuildChannel(guildId, field, channelId) {
  if (field !== 'booking_channel_id' && field !== 'bulletin_channel_id') throw new Error(`bad field ${field}`);
  db.prepare(`INSERT OR IGNORE INTO guild_settings (guild_id) VALUES (?)`).run(guildId);
  db.prepare(`UPDATE guild_settings SET ${field} = ? WHERE guild_id = ?`).run(channelId, guildId);
}

export function listGuildsWithBulletin() {
  return db.prepare(`SELECT guild_id FROM guild_settings WHERE bulletin_channel_id IS NOT NULL`).all().map((r) => r.guild_id);
}

export function listRoles(guildId, roleType) {
  return db
    .prepare(`SELECT role_id FROM guild_roles WHERE guild_id = ? AND role_type = ? ORDER BY rowid`)
    .all(guildId, roleType)
    .map((r) => r.role_id);
}

export function addRole(guildId, roleType, roleId) {
  return db.prepare(`INSERT OR IGNORE INTO guild_roles (guild_id, role_type, role_id) VALUES (?, ?, ?)`).run(guildId, roleType, roleId).changes === 1;
}

export function removeRole(guildId, roleType, roleId) {
  return db.prepare(`DELETE FROM guild_roles WHERE guild_id = ? AND role_type = ? AND role_id = ?`).run(guildId, roleType, roleId).changes === 1;
}

// ---------- orders ----------

export function createOrder({ guildId, channelId, bookerId, startTs, mapName, channelInfo, note, now = Date.now() }) {
  const info = db
    .prepare(
      `INSERT INTO orders (guild_id, channel_id, booker_id, start_ts, map_name, channel_info, note, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)`
    )
    .run(guildId, channelId, bookerId, startTs, mapName, channelInfo ?? null, note ?? null, now);
  return Number(info.lastInsertRowid);
}

export function getOrder(id) {
  return db.prepare(`SELECT * FROM orders WHERE id = ?`).get(id);
}

export function setOrderMessageId(id, messageId) {
  db.prepare(`UPDATE orders SET message_id = ? WHERE id = ?`).run(messageId, id);
}

export function deleteOrder(id) {
  db.prepare(`DELETE FROM orders WHERE id = ?`).run(id);
}

/**
 * 接單：只有 status='open' 且尚未開始的單才會成功。better-sqlite3 為同步執行，
 * 單一 UPDATE 就是原子操作，所以多人同時點擊時只有第一個 changes === 1（先點先贏）。
 */
export function claimOrder(id, takerId, now = Date.now()) {
  return (
    db
      .prepare(`UPDATE orders SET status = 'matched', taker_id = ? WHERE id = ? AND status = 'open' AND start_ts > ? AND booker_id != ?`)
      .run(takerId, id, now, takerId).changes === 1
  );
}

/** 接單者退單：僅限該接單者、單子為 matched 且尚未開始，單子回到 open。 */
export function withdrawOrder(id, takerId, now = Date.now()) {
  return (
    db
      .prepare(`UPDATE orders SET status = 'open', taker_id = NULL WHERE id = ? AND status = 'matched' AND taker_id = ? AND start_ts > ?`)
      .run(id, takerId, now).changes === 1
  );
}

/** 預約者取消：open 或 matched（含尚未開始）皆可。 */
export function cancelOrder(id, bookerId) {
  return (
    db
      .prepare(`UPDATE orders SET status = 'cancelled' WHERE id = ? AND booker_id = ? AND status IN ('open', 'matched')`)
      .run(id, bookerId).changes === 1
  );
}

/**
 * 預約人編輯（單一交易，保證判斷與寫入之間不會被別人接單／退單插隊）：
 * - open：自由修改所有欄位。
 * - matched（時間未到）：時間與地圖已被接單人鎖定。
 *     · 時間或地圖有改 → 單子退回 open、清掉接單人，等於重新開單（回傳 reopened + previousTakerId）。
 *     · 只改頻道／備註 → 維持已媒合（回傳 changed 表示有沒有實際變動）。
 * 其他狀態、非預約人一律失敗。
 */
export function editOrderByBooker(id, bookerId, { startTs, mapName, channelInfo, note }, now = Date.now()) {
  const nextChannel = channelInfo ?? null;
  const nextNote = note ?? null;
  return db.transaction(() => {
    const o = getOrder(id);
    if (!o || o.booker_id !== bookerId) return { ok: false };

    if (o.status === 'open') {
      db.prepare(`UPDATE orders SET start_ts = ?, map_name = ?, channel_info = ?, note = ? WHERE id = ?`).run(startTs, mapName, nextChannel, nextNote, id);
      return { ok: true, wasMatched: false, reopened: false, changed: true, previousTakerId: null };
    }

    if (o.status === 'matched' && o.start_ts > now) {
      const termsChanged = o.start_ts !== startTs || o.map_name !== mapName;
      if (termsChanged) {
        db.prepare(
          `UPDATE orders SET start_ts = ?, map_name = ?, channel_info = ?, note = ?, status = 'open', taker_id = NULL WHERE id = ?`
        ).run(startTs, mapName, nextChannel, nextNote, id);
        return { ok: true, wasMatched: true, reopened: true, changed: true, previousTakerId: o.taker_id };
      }
      const changed = (o.channel_info ?? null) !== nextChannel || (o.note ?? null) !== nextNote;
      if (changed) db.prepare(`UPDATE orders SET channel_info = ?, note = ? WHERE id = ?`).run(nextChannel, nextNote, id);
      return { ok: true, wasMatched: true, reopened: false, changed, previousTakerId: null };
    }
    return { ok: false };
  })();
}

/** 設定遊戲頻道：預約者或接單者、單子為 matched 時可用。 */
export function setOrderChannelInfo(id, userId, channelInfo) {
  return (
    db
      .prepare(
        `UPDATE orders SET channel_info = ? WHERE id = ? AND status = 'matched' AND (booker_id = ? OR taker_id = ?)`
      )
      .run(channelInfo ?? null, id, userId, userId).changes === 1
  );
}

export function expireOrder(id) {
  return db.prepare(`UPDATE orders SET status = 'expired' WHERE id = ? AND status = 'open'`).run(id).changes === 1;
}

export function finishOrder(id) {
  return db.prepare(`UPDATE orders SET status = 'done' WHERE id = ? AND status = 'matched'`).run(id).changes === 1;
}

export function listDueOpenOrders(now = Date.now()) {
  return db.prepare(`SELECT * FROM orders WHERE status = 'open' AND start_ts <= ?`).all(now);
}

export function listStartedMatchedOrders(now = Date.now()) {
  return db.prepare(`SELECT * FROM orders WHERE status = 'matched' AND start_ts <= ?`).all(now);
}

/** 佈告欄用：某伺服器在 [fromMs, toMs) 區間內的已媒合 / 已結束單，依時間排序。 */
export function listBulletinOrders(guildId, fromMs, toMs) {
  return db
    .prepare(
      `SELECT * FROM orders WHERE guild_id = ? AND status IN ('matched', 'done') AND start_ts >= ? AND start_ts < ? ORDER BY start_ts, id`
    )
    .all(guildId, fromMs, toMs);
}

// ---------- bulletin messages ----------

export function getBulletinMessage(guildId, weekStartDate) {
  return db.prepare(`SELECT * FROM bulletin_messages WHERE guild_id = ? AND week_start_date = ?`).get(guildId, weekStartDate);
}

export function listBulletinMessages(guildId) {
  return db.prepare(`SELECT * FROM bulletin_messages WHERE guild_id = ? ORDER BY week_start_date`).all(guildId);
}

export function upsertBulletinMessage({ guildId, weekStartDate, channelId, messageId }) {
  db.prepare(
    `INSERT INTO bulletin_messages (guild_id, week_start_date, channel_id, message_id) VALUES (?, ?, ?, ?)
     ON CONFLICT(guild_id, week_start_date) DO UPDATE SET channel_id = excluded.channel_id, message_id = excluded.message_id`
  ).run(guildId, weekStartDate, channelId, messageId);
}

export function deleteBulletinMessage(guildId, weekStartDate) {
  db.prepare(`DELETE FROM bulletin_messages WHERE guild_id = ? AND week_start_date = ?`).run(guildId, weekStartDate);
}
