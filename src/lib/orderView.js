import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { formatTaipeiDateTime } from './weekUtils.js';

export const COLORS = {
  open: 0xf59e0b,
  matched: 0x57f287,
  done: 0x95a5a6,
  cancelled: 0x95a5a6,
  expired: 0x95a5a6,
};

/** 純數字視為頻道號，顯示成 CH88；其餘照填；空值 = 待確認。 */
export function formatChannelInfo(channelInfo) {
  const v = (channelInfo ?? '').trim();
  if (!v) return '待確認';
  return /^\d+$/.test(v) ? `CH${v}` : v;
}

export function orderMessageLink(order) {
  return `https://discord.com/channels/${order.guild_id}/${order.channel_id}/${order.message_id}`;
}

const TITLES = {
  open: '📋 預約單 · 等待接單',
  matched: '✅ 預約成功，已有人接單',
  done: '🏁 預約已結束',
  cancelled: '❌ 預約已取消',
  expired: '⌛ 預約時間已過期，沒人接單',
};

/**
 * 預約單訊息（embed + 按鈕）。按鈕只有 open / matched 狀態才會出現；
 * 其餘狀態是終態，訊息保留當作紀錄但不可再操作。
 */
export function buildOrderMessage(order) {
  const embed = new EmbedBuilder()
    .setTitle(TITLES[order.status] ?? TITLES.open)
    .setColor(COLORS[order.status] ?? COLORS.open)
    .addFields(
      { name: '時間', value: formatTaipeiDateTime(new Date(order.start_ts)), inline: true },
      { name: '地圖', value: order.map_name, inline: true },
      { name: '頻道', value: formatChannelInfo(order.channel_info), inline: true },
      { name: '預約人', value: `<@${order.booker_id}>`, inline: true }
    );
  if (order.taker_id) embed.addFields({ name: '接單人', value: `<@${order.taker_id}>`, inline: true });
  if (order.note) embed.addFields({ name: '備註', value: order.note });
  embed.setFooter({ text: `預約單 #${order.id} · 台灣時間` });

  const components = [];
  if (order.status === 'open') {
    components.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`order:take:${order.id}`).setLabel('接單').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`order:edit:${order.id}`).setLabel('編輯').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`order:cancel:${order.id}`).setLabel('取消預約').setStyle(ButtonStyle.Danger)
      )
    );
  } else if (order.status === 'matched') {
    components.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`order:chan:${order.id}`).setLabel('設定頻道').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`order:edit:${order.id}`).setLabel('編輯').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`order:withdraw:${order.id}`).setLabel('退單').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`order:cancel:${order.id}`).setLabel('取消預約').setStyle(ButtonStyle.Danger)
      )
    );
  }
  return { content: '', embeds: [embed], components };
}
