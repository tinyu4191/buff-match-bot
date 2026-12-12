import { ActionRowBuilder, SlashCommandBuilder, StringSelectMenuBuilder, MessageFlags } from 'discord.js';
import { getGuildSettings } from '../db/db.js';
import { rollingDateOptions } from '../lib/timeUtils.js';
import { checkRole } from '../lib/permissions.js';
import { deny } from '../lib/discordUtils.js';

export const data = new SlashCommandBuilder()
  .setName('book')
  .setDescription('預約 buff 服務：選擇日期後填寫時間、地圖等資訊')
  .setDMPermission(false);

export async function execute(interaction) {
  const settings = getGuildSettings(interaction.guildId);
  if (!settings.booking_channel_id || !settings.bulletin_channel_id) {
    return deny(interaction, '機器人尚未設定完成，請管理員先使用 `/setup booking-channel` 與 `/setup bulletin-channel`。');
  }
  if (interaction.channelId !== settings.booking_channel_id) {
    return deny(interaction, `請到 <#${settings.booking_channel_id}> 使用預約功能。`);
  }
  const role = checkRole(interaction.guildId, interaction.member, 'booker');
  if (!role.ok) return deny(interaction, role.reason);

  const menu = new StringSelectMenuBuilder()
    .setCustomId('book:date')
    .setPlaceholder('選擇預約日期（今天起 7 天）')
    .addOptions(rollingDateOptions().map((o) => ({ label: o.label, value: o.key })));

  return interaction.reply({
    content: '請選擇預約日期，選好後會跳出視窗讓你填寫時間、地圖、頻道與備註。',
    components: [new ActionRowBuilder().addComponents(menu)],
    flags: MessageFlags.Ephemeral,
  });
}
