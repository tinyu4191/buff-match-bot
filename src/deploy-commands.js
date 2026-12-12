import 'dotenv/config';
import { REST, Routes } from 'discord.js';
import { commandData } from './commands/index.js';

if (!process.env.DISCORD_TOKEN || !process.env.CLIENT_ID) {
  console.error('缺少 DISCORD_TOKEN 或 CLIENT_ID，請參考 .env.example。');
  process.exit(1);
}

const rest = new REST().setToken(process.env.DISCORD_TOKEN);
const body = commandData.map((c) => c.toJSON());
const guildIds = (process.env.GUILD_ID || '').split(',').map((s) => s.trim()).filter(Boolean);

if (guildIds.length > 0) {
  // 每個伺服器獨立註冊，單一伺服器失敗（例如 bot 還沒被邀請）不影響其他伺服器。
  for (const guildId of guildIds) {
    try {
      await rest.put(Routes.applicationGuildCommands(process.env.CLIENT_ID, guildId), { body });
      console.log(`✅ 已對伺服器 ${guildId} 註冊 ${body.length} 個指令（立即生效）`);
    } catch (err) {
      console.error(`❌ 伺服器 ${guildId} 註冊失敗（${err.message}）。確認 bot 已被邀請且邀請時勾了 applications.commands。`);
    }
  }
} else {
  await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body });
  console.log(`✅ 已註冊 ${body.length} 個 global 指令（最多等 1 小時才會出現）`);
}
