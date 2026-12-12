import { ChannelType, PermissionFlagsBits, SlashCommandBuilder, MessageFlags } from 'discord.js';
import { getGuildSettings, setGuildChannel, listRoles, addRole, removeRole } from '../db/db.js';
import { syncBulletin } from '../lib/bulletin.js';
import { deny } from '../lib/discordUtils.js';

const ROLE_TYPE_CHOICES = [
  { name: '預約者（可使用 /book）', value: 'booker' },
  { name: '接單者（可按接單）', value: 'taker' },
];
const ROLE_TYPE_LABEL = { booker: '預約者', taker: '接單者' };

export const data = new SlashCommandBuilder()
  .setName('setup')
  .setDescription('管理員設定：頻道與身分組')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setDMPermission(false)
  .addSubcommand((s) => s.setName('show').setDescription('查看目前設定'))
  .addSubcommand((s) =>
    s
      .setName('booking-channel')
      .setDescription('設定可以使用 /book 與發布接單訊息的頻道')
      .addChannelOption((o) => o.setName('channel').setDescription('預約頻道').addChannelTypes(ChannelType.GuildText).setRequired(true))
  )
  .addSubcommand((s) =>
    s
      .setName('bulletin-channel')
      .setDescription('設定發布本週行程表的佈告欄頻道')
      .addChannelOption((o) => o.setName('channel').setDescription('佈告欄頻道').addChannelTypes(ChannelType.GuildText).setRequired(true))
  )
  .addSubcommand((s) =>
    s
      .setName('add-role')
      .setDescription('新增預約者或接單者身分組（可新增多個）')
      .addStringOption((o) => o.setName('type').setDescription('身分組類型').addChoices(...ROLE_TYPE_CHOICES).setRequired(true))
      .addRoleOption((o) => o.setName('role').setDescription('身分組').setRequired(true))
  )
  .addSubcommand((s) =>
    s
      .setName('remove-role')
      .setDescription('移除預約者或接單者身分組')
      .addStringOption((o) => o.setName('type').setDescription('身分組類型').addChoices(...ROLE_TYPE_CHOICES).setRequired(true))
      .addRoleOption((o) => o.setName('role').setDescription('身分組').setRequired(true))
  );

function reply(interaction, content) {
  return interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

function missingPerms(channel, me) {
  const need = [
    ['ViewChannel', '檢視頻道'],
    ['SendMessages', '發送訊息'],
    ['EmbedLinks', '嵌入連結'],
    ['ReadMessageHistory', '閱讀訊息記錄'],
  ];
  const perms = channel.permissionsFor(me);
  if (!perms) return need.map(([, label]) => label);
  return need.filter(([flag]) => !perms.has(PermissionFlagsBits[flag])).map(([, label]) => label);
}

function describeRoles(guildId, type) {
  const ids = listRoles(guildId, type);
  return ids.length ? ids.map((id) => `<@&${id}>`).join('、') : '（尚未設定）';
}

export async function execute(interaction) {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    return deny(interaction, '只有具備「管理伺服器」權限的人可以使用這個指令。');
  }
  const guildId = interaction.guildId;
  const sub = interaction.options.getSubcommand();

  if (sub === 'show') {
    const s = getGuildSettings(guildId);
    return reply(
      interaction,
      [
        `**預約頻道**：${s.booking_channel_id ? `<#${s.booking_channel_id}>` : '（尚未設定）'}`,
        `**佈告欄頻道**：${s.bulletin_channel_id ? `<#${s.bulletin_channel_id}>` : '（尚未設定）'}`,
        `**預約者身分組**：${describeRoles(guildId, 'booker')}`,
        `**接單者身分組**：${describeRoles(guildId, 'taker')}`,
      ].join('\n')
    );
  }

  if (sub === 'booking-channel' || sub === 'bulletin-channel') {
    const channel = interaction.options.getChannel('channel', true);
    const field = sub === 'booking-channel' ? 'booking_channel_id' : 'bulletin_channel_id';
    setGuildChannel(guildId, field, channel.id);
    const missing = missingPerms(channel, interaction.guild.members.me);
    const warn = missing.length ? `\n⚠️ 機器人在該頻道缺少權限：${missing.join('、')}，請補上，否則功能會失敗。` : '';
    const label = sub === 'booking-channel' ? '預約頻道' : '佈告欄頻道';
    await reply(interaction, `✅ 已將${label}設為 <#${channel.id}>。${warn}`);
    if (sub === 'bulletin-channel') syncBulletin(interaction.client, guildId); // 立即發出本週行程表
    return;
  }

  // add-role / remove-role
  const type = interaction.options.getString('type', true);
  const role = interaction.options.getRole('role', true);
  if (role.id === guildId) return reply(interaction, '不能使用 @everyone；請選擇一個實際的身分組。');
  if (sub === 'add-role') {
    const added = addRole(guildId, type, role.id);
    return reply(interaction, added ? `✅ 已將 <@&${role.id}> 加入${ROLE_TYPE_LABEL[type]}身分組。` : `<@&${role.id}> 本來就是${ROLE_TYPE_LABEL[type]}身分組。`);
  }
  const removed = removeRole(guildId, type, role.id);
  return reply(interaction, removed ? `✅ 已將 <@&${role.id}> 從${ROLE_TYPE_LABEL[type]}身分組移除。` : `<@&${role.id}> 不在${ROLE_TYPE_LABEL[type]}身分組中。`);
}
