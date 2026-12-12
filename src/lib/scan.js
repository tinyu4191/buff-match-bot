import { getOrder, expireOrder, finishOrder, listDueOpenOrders, listStartedMatchedOrders, listGuildsWithBulletin } from '../db/db.js';
import { buildOrderMessage } from './orderView.js';
import { syncBulletin } from './bulletin.js';
import { getWeekStartKey, formatTaipeiDateTime } from './weekUtils.js';

const UNKNOWN_MESSAGE = 10008;

async function fetchOrderMessage(client, order) {
  if (!order.message_id) return { channel: null, message: null };
  const channel = await client.channels.fetch(order.channel_id).catch(() => null);
  if (!channel) return { channel: null, message: null };
  try {
    return { channel, message: await channel.messages.fetch(order.message_id) };
  } catch (err) {
    if (err?.code !== UNKNOWN_MESSAGE) console.error(`[scan] 讀取預約單 #${order.id} 訊息失敗:`, err?.code ?? err);
    return { channel, message: null };
  }
}

async function refreshMessage(client, order) {
  const { channel, message } = await fetchOrderMessage(client, order);
  if (message) await message.edit(buildOrderMessage(order)).catch((err) => console.error(`[scan] 更新預約單 #${order.id} 失敗:`, err?.code ?? err));
  return { channel, message };
}

let running = false;

/**
 * 每分鐘執行一次（啟動時也跑一次，補處理機器人離線期間到期的單）：
 * - 到時間仍沒人接的單 → 標記過期、訊息轉為「預約時間已過期，沒人接單」並 @ 預約人
 * - 已媒合且時間已到的單 → 標記結束、移除按鈕，佈告欄該筆劃掉
 * 先改資料庫再改訊息（資料庫是單一事實來源），單子的狀態轉換是原子的，不會重複處理。
 */
export async function runScan(client, now = new Date()) {
  if (running) return;
  running = true;
  try {
    const nowMs = now.getTime();

    for (const due of listDueOpenOrders(nowMs)) {
      if (!expireOrder(due.id)) continue;
      const order = getOrder(due.id);
      const { channel, message } = await refreshMessage(client, order);
      if (channel) {
        await channel
          .send({
            content: `⌛ <@${order.booker_id}> 你的預約單 #${order.id}（${formatTaipeiDateTime(new Date(order.start_ts))}）時間已過，沒有人接單。`,
            allowedMentions: { users: [order.booker_id] },
            reply: message ? { messageReference: message.id, failIfNotExists: false } : undefined,
          })
          .catch((err) => console.error(`[scan] 通知預約人失敗 #${order.id}:`, err?.code ?? err));
      }
    }

    const touched = new Map(); // guildId -> Set(weekKey)
    for (const started of listStartedMatchedOrders(nowMs)) {
      if (!finishOrder(started.id)) continue;
      const order = getOrder(started.id);
      await refreshMessage(client, order);
      if (!touched.has(order.guild_id)) touched.set(order.guild_id, new Set());
      touched.get(order.guild_id).add(getWeekStartKey(new Date(order.start_ts)));
    }
    for (const [guildId, weeks] of touched) await syncBulletin(client, guildId, [...weeks], now);
  } catch (err) {
    console.error('[scan] 失敗:', err);
  } finally {
    running = false;
  }
}

/** 台灣時間每天 00:00 重整所有伺服器的佈告欄（週二換週時會自動建立新一週的行程表）。 */
export async function resyncAllBulletins(client) {
  for (const guildId of listGuildsWithBulletin()) await syncBulletin(client, guildId);
}
