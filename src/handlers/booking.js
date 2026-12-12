import { ActionRowBuilder, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { getGuildSettings, createOrder, setOrderMessageId, deleteOrder } from '../db/db.js';
import { buildStartTs, rollingDateOptions } from '../lib/timeUtils.js';
import { checkRole } from '../lib/permissions.js';
import { buildOrderMessage } from '../lib/orderView.js';
import { deny, getChannel } from '../lib/discordUtils.js';

function row(input) {
  return new ActionRowBuilder().addComponents(input);
}

/** 預約與編輯共用的欄位定義（編輯時會預填）。 */
export function detailInputs({ map = '', channelInfo = '', note = '' } = {}) {
  const mapInput = new TextInputBuilder()
    .setCustomId('map')
    .setLabel('地圖')
    .setStyle(TextInputStyle.Short)
    .setMaxLength(50)
    .setRequired(true);
  const channelInput = new TextInputBuilder()
    .setCustomId('channel')
    .setLabel('頻道（選填，還沒確定可留空，之後再補）')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('例如 88')
    .setMaxLength(20)
    .setRequired(false);
  const noteInput = new TextInputBuilder()
    .setCustomId('note')
    .setLabel('備註（選填）')
    .setStyle(TextInputStyle.Paragraph)
    .setMaxLength(200)
    .setRequired(false);
  if (map) mapInput.setValue(map);
  if (channelInfo) channelInput.setValue(channelInfo);
  if (note) noteInput.setValue(note);
  return [row(mapInput), row(channelInput), row(noteInput)];
}

export function readDetails(interaction) {
  const get = (id) => interaction.fields.getTextInputValue(id)?.trim() ?? '';
  return { mapName: get('map'), channelInfo: get('channel') || null, note: get('note') || null };
}

/** /book 的日期選單被選取 → 跳出填寫視窗。 */
export async function handleDateSelect(interaction) {
  const dateKey = interaction.values[0];
  const option = rollingDateOptions().find((o) => o.key === dateKey);
  if (!option) {
    // 選單是昨天的，日期已經不在今天起 7 天內。
    return interaction.update({ content: '這個選單已過期，請重新輸入 `/book`。', components: [] });
  }
  const timeInput = new TextInputBuilder()
    .setCustomId('time')
    .setLabel('時間（HH:MM，24 小時制，台灣時間）')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('例如 21:30')
    .setMinLength(4)
    .setMaxLength(5)
    .setRequired(true);
  const modal = new ModalBuilder()
    .setCustomId(`book:modal:${dateKey}`)
    .setTitle(`預約 ${option.label}`.slice(0, 45))
    .addComponents(row(timeInput), ...detailInputs());
  return interaction.showModal(modal);
}

/** 預約視窗送出 → 建立預約單並在頻道發布接單訊息。 */
export async function handleBookModal(interaction) {
  const dateKey = interaction.customId.split(':')[2];
  if (!rollingDateOptions().some((o) => o.key === dateKey)) {
    return deny(interaction, '日期已過期，請重新輸入 `/book`。');
  }
  const settings = getGuildSettings(interaction.guildId);
  if (!settings.booking_channel_id || interaction.channelId !== settings.booking_channel_id) {
    return deny(interaction, `請到 <#${settings.booking_channel_id}> 使用預約功能。`);
  }
  const role = checkRole(interaction.guildId, interaction.member, 'booker');
  if (!role.ok) return deny(interaction, role.reason);

  const timeText = interaction.fields.getTextInputValue('time');
  const { mapName, channelInfo, note } = readDetails(interaction);
  const startTs = buildStartTs(dateKey, timeText);
  if (startTs === null) return deny(interaction, `時間格式不正確：「${timeText}」。請用 HH:MM，例如 21:30，請重新輸入 \`/book\`。`);
  if (startTs <= Date.now()) return deny(interaction, `「${dateKey} ${timeText}」已經過了，請重新輸入 \`/book\` 選擇之後的時間。`);
  if (!mapName) return deny(interaction, '地圖不能是空白，請重新輸入 `/book`。');

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const id = createOrder({
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    bookerId: interaction.user.id,
    startTs,
    mapName,
    channelInfo,
    note,
  });
  try {
    const order = { id, guild_id: interaction.guildId, channel_id: interaction.channelId, booker_id: interaction.user.id, taker_id: null, start_ts: startTs, map_name: mapName, channel_info: channelInfo, note, status: 'open' };
    const channel = await getChannel(interaction);
    const sent = await channel.send(buildOrderMessage(order));
    setOrderMessageId(id, sent.id);
    return interaction.editReply({ content: `✅ 已送出預約單 #${id}，等待有人接單。` });
  } catch (err) {
    console.error(`[book] 發布預約單 #${id} 失敗:`, err);
    deleteOrder(id);
    return interaction.editReply({ content: '❌ 發布預約單失敗（機器人可能缺少該頻道的發送訊息／嵌入連結權限），請通知管理員。' });
  }
}
