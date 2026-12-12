import 'dotenv/config';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { handleInteraction } from './handlers/interactions.js';
import { runScan, resyncAllBulletins } from './lib/scan.js';
import { msUntilNextTaipeiMidnight } from './lib/weekUtils.js';

if (!process.env.DISCORD_TOKEN) {
  console.error('缺少 DISCORD_TOKEN，請參考 .env.example 建立 .env。');
  process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, async (c) => {
  console.log(`✅ 已登入為 ${c.user.tag}`);

  await runScan(client); // 補處理離線期間到期的單
  await resyncAllBulletins(client);

  setInterval(() => runScan(client), 60 * 1000);

  const scheduleMidnight = () => {
    setTimeout(async () => {
      await resyncAllBulletins(client).catch((err) => console.error('[midnight] 重整佈告欄失敗:', err));
      scheduleMidnight();
    }, msUntilNextTaipeiMidnight() + 1000);
  };
  scheduleMidnight();
});

client.on(Events.InteractionCreate, handleInteraction);
client.on(Events.Error, (err) => console.error('[client] error:', err));
process.on('unhandledRejection', (err) => console.error('[unhandledRejection]', err));

client.login(process.env.DISCORD_TOKEN);
