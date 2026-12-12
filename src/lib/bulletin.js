import { EmbedBuilder } from 'discord.js';
import {
  getGuildSettings,
  getBulletinMessage,
  upsertBulletinMessage,
  deleteBulletinMessage,
  listBulletinOrders,
} from '../db/db.js';
import {
  getWeekStartKey,
  getWeekRangeLabel,
  weekStartMs,
  weekEndMs,
  formatTaipeiDateHeader,
  formatTaipeiTime,
} from './weekUtils.js';
import { formatChannelInfo, orderMessageLink } from './orderView.js';

const UNKNOWN_MESSAGE = 10008; // 只有這個代碼才代表訊息真的被刪了；其他錯誤（權限、限流）不能當作已刪除，否則會重複發布。
const DESC_LIMIT = 4000; // embed description 上限 4096，留一點餘裕

const BULLETIN_TITLE = '🗓️ 本週預約行程表';
const EMPTY_TEXT = '🗓️ 本週尚無預約';

/** 純函式：依訂單建出該週的佈告欄內容，方便測試。 */
export function buildBulletinPayload({ weekStartKey, orders, now = new Date() }) {
  if (orders.length === 0) return { content: EMPTY_TEXT, embeds: [] };

  const byDay = new Map();
  for (const o of orders) {
    const date = new Date(o.start_ts);
    const key = formatTaipeiDateHeader(date);
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(o);
  }

  const lines = [];
  for (const [dayLabel, dayOrders] of byDay) {
    lines.push(`**${dayLabel}**`);
    for (const o of dayOrders) {
      const ended = o.start_ts <= now.getTime();
      const parts = [
        `🕘 ${formatTaipeiTime(new Date(o.start_ts))}`,
        `📍${o.map_name}`,
        formatChannelInfo(o.channel_info),
        `<@${o.booker_id}> ⇄ <@${o.taker_id}>`,
      ];
      let line = parts.join(' ｜');
      if (o.note) line += `\n　💬 ${o.note}`;
      line += ` [→](${orderMessageLink(o)})`;
      lines.push(ended ? `~~${line}~~ *(已結束)*` : line);
    }
    lines.push('');
  }

  let body = lines.join('\n').trim();
  if (body.length > DESC_LIMIT) body = `${body.slice(0, DESC_LIMIT)}\n…（內容過長，已截斷）`;

  const embed = new EmbedBuilder()
    .setTitle(BULLETIN_TITLE)
    .setDescription(`\`${getWeekRangeLabel(weekStartKey)}\`\n\n${body}`)
    .setColor('#57F287')
    .setFooter({ text: '最後更新' })
    .setTimestamp(now);
  return { content: null, embeds: [embed] };
}

// 訊息已經是同樣內容就不用編輯（footer 時間戳每次都會變，刻意忽略）。
function showsSameContent(msg, payload) {
  const msgEmbeds = msg.embeds ?? [];
  if (payload.embeds.length === 0) return msgEmbeds.length === 0 && (msg.content ?? '') === (payload.content ?? '');
  if (msgEmbeds.length !== 1 || (msg.content ?? '') !== '') return false;
  const cur = msgEmbeds[0];
  const next = payload.embeds[0].data ?? payload.embeds[0];
  return cur.title === next.title && cur.description === next.description;
}

async function fetchTracked(channel, messageId) {
  try {
    return { msg: await channel.messages.fetch(messageId), gone: false, err: null };
  } catch (err) {
    return { msg: null, gone: err?.code === UNKNOWN_MESSAGE, err };
  }
}

async function syncWeek(client, guildId, channel, weekKey, now) {
  const orders = listBulletinOrders(guildId, weekStartMs(weekKey), weekEndMs(weekKey));
  const existing = getBulletinMessage(guildId, weekKey);
  const isCurrent = weekKey === getWeekStartKey(now);

  // 非本週且沒有任何單：把舊訊息清掉，不留過期內容。
  if (orders.length === 0 && !isCurrent) {
    if (!existing) return;
    const tracked = await fetchTracked(channel, existing.message_id);
    if (!tracked.msg && !tracked.gone) {
      console.error(`[bulletin ${guildId}] 無法查詢舊訊息 ${existing.message_id}（${tracked.err?.code ?? tracked.err}），保留紀錄下次再清。`);
      return;
    }
    if (tracked.msg) await tracked.msg.delete().catch(() => {});
    deleteBulletinMessage(guildId, weekKey);
    return;
  }

  const payload = buildBulletinPayload({ weekStartKey: weekKey, orders, now });

  if (existing) {
    // 佈告欄頻道被換過：舊頻道的訊息不再追蹤，改在新頻道重發。
    if (existing.channel_id === channel.id) {
      const tracked = await fetchTracked(channel, existing.message_id);
      if (tracked.msg) {
        if (!showsSameContent(tracked.msg, payload)) await tracked.msg.edit(payload);
        return;
      }
      if (!tracked.gone) {
        console.error(
          `[bulletin ${guildId}] 無法查詢行程表訊息 ${existing.message_id}（${tracked.err?.code ?? tracked.err}）——不重發以免重複。請檢查機器人在佈告欄頻道的「閱讀訊息記錄」權限。`
        );
        return;
      }
      console.warn(`[bulletin ${guildId}] 週 ${weekKey} 的行程表訊息已被刪除，重新發布。`);
    }
  }

  const sent = await channel.send(payload);
  upsertBulletinMessage({ guildId, weekStartDate: weekKey, channelId: channel.id, messageId: sent.id });
}

// 同一個伺服器的同步排隊執行，避免兩個事件同時看到「訊息不存在」而各發一則。
const queues = new Map();

/**
 * 同步佈告欄。weekKeys 為需要重整的週（週二 YYYY-MM-DD）；本週一律會一起處理。
 * 內部錯誤只記錄不外拋，不會影響呼叫端（按鈕操作等）。
 */
export function syncBulletin(client, guildId, weekKeys = [], now = new Date()) {
  const previous = queues.get(guildId) || Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(async () => {
      const settings = getGuildSettings(guildId);
      if (!settings.bulletin_channel_id) return;
      const channel = await client.channels.fetch(settings.bulletin_channel_id).catch(() => null);
      if (!channel?.isTextBased?.()) {
        console.warn(`[bulletin ${guildId}] 佈告欄頻道 ${settings.bulletin_channel_id} 找不到或不是文字頻道。`);
        return;
      }
      const keys = new Set([getWeekStartKey(now), ...weekKeys]);
      // 舊的先、新的後，重發的訊息才會依週次由舊到新排在頻道底部。
      for (const key of [...keys].sort()) await syncWeek(client, guildId, channel, key, now);
    })
    .catch((err) => console.error(`[bulletin ${guildId}] 同步失敗:`, err));
  queues.set(guildId, next);
  return next;
}
