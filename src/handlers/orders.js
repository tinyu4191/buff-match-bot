import { ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { getOrder, claimOrder, cancelOrder, withdrawOrder, editOrderByBooker, setOrderChannelInfo } from '../db/db.js';
import { buildOrderMessage, formatChannelInfo } from '../lib/orderView.js';
import { checkRole } from '../lib/permissions.js';
import { syncBulletin } from '../lib/bulletin.js';
import { getWeekStartKey, formatMonthDayTime, formatTaipeiDateTime } from '../lib/weekUtils.js';
import { parseMonthDayTime } from '../lib/timeUtils.js';
import { deny, notify } from '../lib/discordUtils.js';
import { detailInputs, readDetails } from './booking.js';

const STATUS_TEXT = {
  open: '尚在等待接單',
  matched: '已經有人接單了',
  done: '已經結束了',
  cancelled: '已經被取消了',
  expired: '已經過期了',
};

function weekKeyOf(order) {
  return getWeekStartKey(new Date(order.start_ts));
}

function loadOrder(interaction, id) {
  const order = getOrder(id);
  return order ?? null;
}

export async function handleOrderButton(interaction) {
  const [, action, idText] = interaction.customId.split(':');
  const id = Number(idText);
  const order = loadOrder(interaction, id);
  if (!order) return deny(interaction, '找不到這張預約單（可能已被清除）。');
  const handler = { take, edit, cancel, withdraw, chan }[action];
  if (!handler) return deny(interaction, '未知的操作。');
  return handler(interaction, order);
}

// ---------- 接單 ----------
async function take(interaction, order) {
  const role = checkRole(interaction.guildId, interaction.member, 'taker');
  if (!role.ok) return deny(interaction, role.reason);
  if (interaction.user.id === order.booker_id) return deny(interaction, '不能接自己的預約單。');

  if (!claimOrder(order.id, interaction.user.id)) {
    const latest = getOrder(order.id);
    if (latest.status === 'open') return deny(interaction, '這張單的時間已經過了，無法接單。');
    return deny(interaction, `來晚一步，這張預約單${STATUS_TEXT[latest.status] ?? '已無法接單'}。`);
  }
  const updated = getOrder(order.id);
  await interaction.update(buildOrderMessage(updated));
  await notify(
    interaction,
    `🎉 <@${updated.booker_id}> 你的預約單 #${updated.id} 已由 <@${updated.taker_id}> 接單！時間 ${formatTaipeiDateTime(new Date(updated.start_ts))}，頻道：${formatChannelInfo(updated.channel_info)}。有問題請直接私訊對方。`,
    [updated.booker_id, updated.taker_id]
  ).catch((err) => console.error('[take] 通知失敗:', err));
  syncBulletin(interaction.client, updated.guild_id, [weekKeyOf(updated)]);
}

// ---------- 編輯（僅預約人） ----------
// 待接單：全部可改。已媒合：時間與地圖已鎖定，若要改就會退回待接單重新開單；只改頻道／備註則維持媒合。
async function edit(interaction, order) {
  if (interaction.user.id !== order.booker_id) return deny(interaction, '只有預約人可以編輯這張預約單。');
  if (order.status !== 'open' && order.status !== 'matched') return deny(interaction, `這張預約單${STATUS_TEXT[order.status]}，無法編輯。`);
  if (order.status === 'matched' && order.start_ts <= Date.now()) return deny(interaction, '這張預約單的時間已經到了，無法編輯。');

  const whenInput = new TextInputBuilder()
    .setCustomId('when')
    .setLabel('日期與時間（MM/DD HH:MM，台灣時間）')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('例如 12/15 21:30')
    .setMaxLength(12)
    .setRequired(true)
    .setValue(formatMonthDayTime(new Date(order.start_ts)));
  const modal = new ModalBuilder()
    .setCustomId(`order:editmodal:${order.id}`)
    .setTitle(order.status === 'matched' ? `編輯 #${order.id}（改時間／地圖會重新開單）` : `編輯預約單 #${order.id}`)
    .addComponents(
      new ActionRowBuilder().addComponents(whenInput),
      ...detailInputs({ map: order.map_name, channelInfo: order.channel_info ?? '', note: order.note ?? '' })
    );
  return interaction.showModal(modal);
}

export async function handleEditModal(interaction) {
  const id = Number(interaction.customId.split(':')[2]);
  const before = getOrder(id);
  if (!before) return deny(interaction, '找不到這張預約單。');
  if (interaction.user.id !== before.booker_id) return deny(interaction, '只有預約人可以編輯這張預約單。');

  const whenText = interaction.fields.getTextInputValue('when');
  const startTs = parseMonthDayTime(whenText);
  if (startTs === null) return deny(interaction, `日期時間格式不正確：「${whenText}」。請用 MM/DD HH:MM，例如 12/15 21:30。`);
  if (startTs <= Date.now()) return deny(interaction, '這個時間已經過了，請填之後的時間。');
  const { mapName, channelInfo, note } = readDetails(interaction);
  if (!mapName) return deny(interaction, '地圖不能是空白。');

  const result = editOrderByBooker(id, interaction.user.id, { startTs, mapName, channelInfo, note });
  if (!result.ok) {
    const latest = getOrder(id);
    return deny(interaction, `這張預約單${STATUS_TEXT[latest.status] ?? '已無法編輯'}，無法編輯。`);
  }

  const updated = getOrder(id);
  // 編輯視窗是從預約單訊息上的按鈕開啟的，所以可以直接原地更新那則訊息。
  await interaction.update(buildOrderMessage(updated));

  if (result.reopened) {
    // 時間或地圖變了 → 原接單人的承諾失效，單子重新開放，佈告欄舊的那週（以及新的那週）都要更新。
    await notify(
      interaction,
      `🔄 <@${before.booker_id}> 修改了預約單 #${id} 的時間或地圖，單子已重新開放接單。<@${result.previousTakerId}> 你原本的接單已失效，若仍可配合請重新按「接單」。`,
      [before.booker_id, result.previousTakerId]
    ).catch((err) => console.error('[edit] 通知失敗:', err));
    syncBulletin(interaction.client, updated.guild_id, [weekKeyOf(before), weekKeyOf(updated)]);
  } else if (result.wasMatched && result.changed) {
    await notify(interaction, `📣 <@${before.booker_id}> 更新了預約單 #${id} 的頻道／備註，<@${before.taker_id}> 請留意。`, [before.booker_id, before.taker_id]).catch((err) =>
      console.error('[edit] 通知失敗:', err)
    );
    syncBulletin(interaction.client, updated.guild_id, [weekKeyOf(updated)]);
  }
}

// ---------- 取消（僅預約人；待接單或已媒合皆可） ----------
async function cancel(interaction, order) {
  if (interaction.user.id !== order.booker_id) return deny(interaction, '只有預約人可以取消這張預約單。');
  if (!cancelOrder(order.id, interaction.user.id)) {
    const latest = getOrder(order.id);
    return deny(interaction, `這張預約單${STATUS_TEXT[latest.status] ?? '已無法取消'}，無法取消。`);
  }
  const updated = getOrder(order.id);
  await interaction.update(buildOrderMessage(updated));
  if (order.status === 'matched' && order.taker_id) {
    await notify(interaction, `❌ <@${order.booker_id}> 已取消預約單 #${order.id}，<@${order.taker_id}> 請知悉，這筆不用過去了。`, [order.booker_id, order.taker_id]).catch((err) =>
      console.error('[cancel] 通知失敗:', err)
    );
    syncBulletin(interaction.client, updated.guild_id, [weekKeyOf(updated)]);
  }
}

// ---------- 退單（僅接單人） ----------
async function withdraw(interaction, order) {
  if (interaction.user.id !== order.taker_id) return deny(interaction, '只有這張單的接單人可以退單。');
  if (!withdrawOrder(order.id, interaction.user.id)) {
    const latest = getOrder(order.id);
    return deny(interaction, latest.status === 'matched' ? '這張單的時間已經到了，無法退單。' : `這張預約單${STATUS_TEXT[latest.status] ?? '已無法退單'}，無法退單。`);
  }
  const updated = getOrder(order.id);
  await interaction.update(buildOrderMessage(updated));
  await notify(interaction, `↩️ <@${order.taker_id}> 已退單，<@${order.booker_id}> 的預約單 #${order.id} 重新開放接單。`, [order.taker_id, order.booker_id]).catch((err) =>
    console.error('[withdraw] 通知失敗:', err)
  );
  syncBulletin(interaction.client, updated.guild_id, [weekKeyOf(updated)]);
}

// ---------- 設定頻道（預約人或接單人，已媒合時） ----------
async function chan(interaction, order) {
  if (interaction.user.id !== order.booker_id && interaction.user.id !== order.taker_id) {
    return deny(interaction, '只有預約人或接單人可以設定頻道。');
  }
  if (order.status !== 'matched') return deny(interaction, `這張預約單${STATUS_TEXT[order.status]}，無法設定頻道。`);
  const input = new TextInputBuilder()
    .setCustomId('channel')
    .setLabel('頻道（留空 = 改回待確認）')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('例如 88')
    .setMaxLength(20)
    .setRequired(false);
  if (order.channel_info) input.setValue(order.channel_info);
  const modal = new ModalBuilder()
    .setCustomId(`order:chanmodal:${order.id}`)
    .setTitle(`設定頻道 · 預約單 #${order.id}`)
    .addComponents(new ActionRowBuilder().addComponents(input));
  return interaction.showModal(modal);
}

export async function handleChannelModal(interaction) {
  const id = Number(interaction.customId.split(':')[2]);
  const channelInfo = interaction.fields.getTextInputValue('channel')?.trim() || null;
  if (!setOrderChannelInfo(id, interaction.user.id, channelInfo)) {
    const latest = getOrder(id);
    return deny(interaction, latest ? `這張預約單${STATUS_TEXT[latest.status] ?? '已無法設定頻道'}，或你不是當事人，無法設定頻道。` : '找不到這張預約單。');
  }
  const updated = getOrder(id);
  await interaction.update(buildOrderMessage(updated));
  const other = interaction.user.id === updated.booker_id ? updated.taker_id : updated.booker_id;
  await notify(interaction, `📣 <@${interaction.user.id}> 已將預約單 #${id} 的頻道更新為：${formatChannelInfo(updated.channel_info)}。<@${other}> 請留意。`, [interaction.user.id, other]).catch((err) =>
    console.error('[chan] 通知失敗:', err)
  );
  syncBulletin(interaction.client, updated.guild_id, [weekKeyOf(updated)]);
}
