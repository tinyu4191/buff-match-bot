import { MessageFlags } from 'discord.js';
import { commands } from '../commands/index.js';
import { handleDateSelect, handleBookModal } from './booking.js';
import { handleOrderButton, handleEditModal, handleChannelModal } from './orders.js';

async function route(interaction) {
  if (interaction.isChatInputCommand()) {
    return commands.get(interaction.commandName)?.execute(interaction);
  }
  if (interaction.isStringSelectMenu() && interaction.customId === 'book:date') {
    return handleDateSelect(interaction);
  }
  if (interaction.isButton() && interaction.customId.startsWith('order:')) {
    return handleOrderButton(interaction);
  }
  if (interaction.isModalSubmit()) {
    const id = interaction.customId;
    if (id.startsWith('book:modal:')) return handleBookModal(interaction);
    if (id.startsWith('order:editmodal:')) return handleEditModal(interaction);
    if (id.startsWith('order:chanmodal:')) return handleChannelModal(interaction);
  }
}

export async function handleInteraction(interaction) {
  try {
    await route(interaction);
  } catch (err) {
    console.error(`[interaction ${interaction.customId ?? interaction.commandName}] 錯誤:`, err);
    const payload = { content: '❌ 發生錯誤，請稍後再試；若持續發生請通知管理員。', flags: MessageFlags.Ephemeral };
    try {
      if (interaction.replied || interaction.deferred) await interaction.followUp(payload);
      else await interaction.reply(payload);
    } catch {
      /* 互動已逾時，無法再回覆 */
    }
  }
}
