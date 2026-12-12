import { MessageFlags } from 'discord.js';

export function deny(interaction, content) {
  return interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

export async function getChannel(interaction) {
  return interaction.channel ?? (await interaction.client.channels.fetch(interaction.channelId));
}

/** 在預約單訊息底下回覆並真的 @ 指定的人（embed 內的 @ 不會通知，所以通知一律走訊息本文）。 */
export async function notify(interaction, content, userIds, replyToMessageId = interaction.message?.id) {
  const channel = await getChannel(interaction);
  return channel.send({
    content,
    allowedMentions: { users: [...new Set(userIds)], repliedUser: false },
    reply: replyToMessageId ? { messageReference: replyToMessageId, failIfNotExists: false } : undefined,
  });
}
