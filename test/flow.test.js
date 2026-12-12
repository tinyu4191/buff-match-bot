process.env.DB_PATH = ':memory:';
import test from 'node:test';
import assert from 'node:assert/strict';

const dbm = await import('../src/db/db.js');
const { syncBulletin, buildBulletinPayload } = await import('../src/lib/bulletin.js');
const { runScan } = await import('../src/lib/scan.js');
const { buildOrderMessage } = await import('../src/lib/orderView.js');
const { handleOrderButton, handleChannelModal, handleEditModal } = await import('../src/handlers/orders.js');
const { buildStartTs } = await import('../src/lib/timeUtils.js');
const { formatMonthDayTime } = await import('../src/lib/weekUtils.js');

// ---------- 假的 Discord client / channel ----------
function fakeChannel(id) {
  const store = new Map();
  let n = 0;
  const ch = {
    id,
    sent: [],
    edits: 0,
    isTextBased: () => true,
    store,
    messages: {
      fetch: async (mid) => {
        if (ch.failFetchWith) throw Object.assign(new Error('boom'), { code: ch.failFetchWith });
        const m = store.get(mid);
        if (!m) throw Object.assign(new Error('Unknown Message'), { code: 10008 });
        return m;
      },
    },
    send: async (payload) => {
      const msg = {
        id: `${id}-m${++n}`,
        content: payload.content ?? '',
        embeds: (payload.embeds ?? []).map((e) => e.data ?? e),
        components: payload.components ?? [],
        edit: async (p) => {
          ch.edits++;
          msg.content = p.content ?? '';
          msg.embeds = (p.embeds ?? []).map((e) => e.data ?? e);
          msg.components = p.components ?? msg.components;
        },
        delete: async () => store.delete(msg.id),
      };
      store.set(msg.id, msg);
      ch.sent.push(payload);
      return msg;
    },
  };
  return ch;
}
function fakeClient(...channels) {
  const map = new Map(channels.map((c) => [c.id, c]));
  return { channels: { fetch: async (id) => map.get(id) ?? null } };
}
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

// ---------- 佈告欄 ----------
test('佈告欄：發一次、內容不變不重複編輯、取消後清空、非本週空週被清掉、訊息被刪會重發、其他錯誤不重發', async () => {
  const G = 'g1';
  const bul = fakeChannel('bul');
  const client = fakeClient(bul);
  dbm.setGuildChannel(G, 'bulletin_channel_id', 'bul');
  const now = new Date('2026-12-12T00:30:00Z'); // 台灣週六，週期 12/08 起

  const mk = (dateKey, time) =>
    dbm.createOrder({ guildId: G, channelId: 'c', bookerId: 'B', startTs: buildStartTs(dateKey, time), mapName: '地圖', channelInfo: '88', note: '備註', now: 0 });
  const o1 = mk('2026-12-13', '21:00'); // 本週
  const o2 = mk('2026-12-16', '20:00'); // 下週
  for (const id of [o1, o2]) {
    dbm.setOrderMessageId(id, `msg${id}`);
    dbm.claimOrder(id, 'T', 0);
  }

  await syncBulletin(client, G, ['2026-12-08', '2026-12-15'], now);
  assert.equal(bul.sent.length, 2, '本週與下週各一則');
  const thisWeek = [...bul.store.values()][0];
  assert.match(thisWeek.embeds[0].description, /12\/08 \(二\) ～ 12\/14 \(一\)/);
  assert.match(thisWeek.embeds[0].description, /<@B> ⇄ <@T>/);
  assert.match(thisWeek.embeds[0].description, /CH88/);

  const editsBefore = bul.edits;
  await syncBulletin(client, G, ['2026-12-08', '2026-12-15'], now);
  assert.equal(bul.sent.length, 2, '再次同步不重發');
  assert.equal(bul.edits, editsBefore, '內容沒變就不編輯');

  dbm.cancelOrder(o1, 'B');
  await syncBulletin(client, G, ['2026-12-08'], now);
  assert.equal(thisWeek.embeds.length, 0, '本週沒單時顯示空白文字');
  assert.match(thisWeek.content, /尚無預約/);

  dbm.cancelOrder(o2, 'B');
  await syncBulletin(client, G, ['2026-12-15'], now);
  assert.equal(bul.store.size, 1, '下週已無單，該週訊息被清掉；本週保留');
  assert.equal(dbm.getBulletinMessage(G, '2026-12-15'), undefined);

  // 訊息被手動刪除 → 重發
  bul.store.clear();
  await syncBulletin(client, G, [], now);
  assert.equal(bul.store.size, 1, '10008 時重發');

  // 其他錯誤（例如缺權限）→ 不能當作已刪除而重發
  bul.failFetchWith = 50013;
  const sentBefore = bul.sent.length;
  const err = console.error;
  console.error = () => {};
  await syncBulletin(client, G, [], now);
  console.error = err;
  assert.equal(bul.sent.length, sentBefore, '權限錯誤不重發');
});

test('佈告欄：已過時間的行程劃掉並標示已結束', () => {
  const start = buildStartTs('2026-12-13', '21:00');
  const orders = [{ id: 1, guild_id: 'g', channel_id: 'c', message_id: 'm', booker_id: 'B', taker_id: 'T', start_ts: start, map_name: 'X', channel_info: null, note: null }];
  const before = buildBulletinPayload({ weekStartKey: '2026-12-08', orders, now: new Date(start - 1000) });
  const after = buildBulletinPayload({ weekStartKey: '2026-12-08', orders, now: new Date(start + 1000) });
  assert.doesNotMatch(before.embeds[0].data.description, /已結束/);
  assert.match(after.embeds[0].data.description, /~~.*~~ \*\(已結束\)\*/s);
  assert.match(before.embeds[0].data.description, /待確認/);
});

// ---------- 逾時掃描 ----------
test('掃描：沒人接單的過期單轉為過期並 @ 預約人；已媒合且時間到的轉為結束', async () => {
  const G = 'g2';
  const ch = fakeChannel('book');
  const bul = fakeChannel('bul2');
  const client = fakeClient(ch, bul);
  dbm.setGuildChannel(G, 'bulletin_channel_id', 'bul2');
  const now = new Date();
  const mkOrder = async (startOffsetMs) => {
    const id = dbm.createOrder({ guildId: G, channelId: 'book', bookerId: 'B', startTs: now.getTime() + startOffsetMs, mapName: 'M', now: 0 });
    const msg = await ch.send(buildOrderMessage(dbm.getOrder(id)));
    dbm.setOrderMessageId(id, msg.id);
    return { id, msg };
  };
  const a = await mkOrder(60_000); // 1 分鐘後才開始（尚未過期）
  const b = await mkOrder(-1000); // 已到時間，未接單
  const c = await mkOrder(30_000);
  dbm.claimOrder(c.id, 'T', now.getTime());

  await runScan(client, now);
  assert.equal(dbm.getOrder(a.id).status, 'open');
  assert.equal(dbm.getOrder(b.id).status, 'expired');
  assert.equal(b.msg.embeds[0].title, '⌛ 預約時間已過期，沒人接單');
  assert.equal(b.msg.components.length, 0, '按鈕移除');
  const ping = ch.sent.find((p) => typeof p.content === 'string' && p.content.includes('沒有人接單'));
  assert.ok(ping && ping.content.includes('<@B>') && ping.allowedMentions.users.includes('B'));
  assert.equal(dbm.getOrder(c.id).status, 'matched');

  // 再掃一次（模擬 1 分鐘後）：c 時間到 → done；b 不會重複通知
  const pingsBefore = ch.sent.length;
  await runScan(client, new Date(now.getTime() + 120_000));
  assert.equal(dbm.getOrder(c.id).status, 'done');
  assert.equal(c.msg.components.length, 0);
  assert.equal(dbm.getOrder(a.id).status, 'expired');
  assert.equal(ch.sent.length, pingsBefore + 1, '只多 a 的過期通知，b 不重複');
});

// ---------- 按鈕流程 ----------
function fakeInteraction(client, ch, msg, { customId, userId, roles = [], guildId = 'g3' }) {
  const out = { updated: null, replied: null, modal: null };
  return {
    out,
    customId,
    guildId,
    channelId: ch.id,
    channel: ch,
    client,
    message: msg,
    user: { id: userId },
    member: { roles },
    fields: { getTextInputValue: () => '' },
    update: async (p) => (out.updated = p),
    reply: async (p) => (out.replied = p),
    showModal: async (m) => (out.modal = m),
  };
}

test('按鈕流程：接單（先點先贏）→ 設定頻道 → 退單 → 重新接單 → 取消', async () => {
  const G = 'g3';
  const ch = fakeChannel('book3');
  const bul = fakeChannel('bul3');
  const client = fakeClient(ch, bul);
  dbm.setGuildChannel(G, 'bulletin_channel_id', 'bul3');
  dbm.addRole(G, 'taker', 'roleT');

  const startTs = Date.now() + 3600_000;
  const id = dbm.createOrder({ guildId: G, channelId: 'book3', bookerId: 'B', startTs, mapName: '地圖', now: 0 });
  const msg = await ch.send(buildOrderMessage(dbm.getOrder(id)));
  dbm.setOrderMessageId(id, msg.id);
  const press = (action, userId, roles = ['roleT']) => {
    const it = fakeInteraction(client, ch, msg, { customId: `order:${action}:${id}`, userId, roles });
    return handleOrderButton(it).then(() => it.out);
  };
  const title = (out) => out.updated?.embeds?.[0]?.data?.title;
  const text = (out) => out.replied?.content;

  // 沒有接單身分組 / 預約人自己 → 拒絕
  assert.match(text(await press('take', 'nobody', [])), /沒有接單資格/);
  assert.match(text(await press('take', 'B')), /不能接自己/);

  // 兩人同時搶單：只有一人成功
  const [r1, r2] = await Promise.all([press('take', 'T1'), press('take', 'T2')]);
  const winners = [r1, r2].filter((r) => title(r) === '✅ 預約成功，已有人接單');
  const losers = [r1, r2].filter((r) => /來晚一步/.test(text(r) ?? ''));
  assert.equal(winners.length, 1);
  assert.equal(losers.length, 1);
  const taker = dbm.getOrder(id).taker_id;
  assert.ok(['T1', 'T2'].includes(taker));
  const matchedPing = ch.sent.find((p) => p.content?.includes('已由'));
  assert.ok(matchedPing.allowedMentions.users.includes('B') && matchedPing.allowedMentions.users.includes(taker));
  await wait();
  assert.equal(bul.store.size, 1, '媒合後佈告欄出現行程');
  assert.match([...bul.store.values()][0].embeds[0].description, new RegExp(`<@B> ⇄ <@${taker}>`));

  // 設定頻道：外人不行、接單人可以，且 @ 對方
  assert.match(text(await press('chan', 'stranger')), /只有預約人或接單人/);
  const chanIt = fakeInteraction(client, ch, msg, { customId: `order:chanmodal:${id}`, userId: taker });
  chanIt.fields.getTextInputValue = () => '88';
  await handleChannelModal(chanIt);
  assert.equal(dbm.getOrder(id).channel_info, '88');
  assert.equal(chanIt.out.updated.embeds[0].data.fields.find((f) => f.name === '頻道').value, 'CH88');
  const chanPing = ch.sent.find((p) => p.content?.includes('已將預約單'));
  assert.ok(chanPing.allowedMentions.users.includes('B'), '通知另一方（預約人）');
  await wait();
  assert.match([...bul.store.values()][0].embeds[0].description, /CH88/);

  // 退單：非接單人不行；接單人可以，單子重新開放，佈告欄移除
  assert.match(text(await press('withdraw', 'B')), /只有這張單的接單人/);
  const w = await press('withdraw', taker);
  assert.equal(title(w), '📋 預約單 · 等待接單');
  assert.equal(dbm.getOrder(id).status, 'open');
  await wait();
  assert.match([...bul.store.values()][0].content, /尚無預約/);

  // 重新開放後別人可接；之後預約人取消 → 通知接單人、佈告欄清除
  const again = await press('take', 'T3');
  assert.equal(title(again), '✅ 預約成功，已有人接單');
  assert.match(text(await press('cancel', 'T3')), /只有預約人/);
  const cancelled = await press('cancel', 'B');
  assert.equal(title(cancelled), '❌ 預約已取消');
  assert.equal(cancelled.updated.components.length, 0);
  assert.ok(ch.sent.some((p) => p.content?.includes('已取消預約單') && p.allowedMentions.users.includes('T3')));
  assert.match(text(await press('take', 'T1')), /已經被取消/);
});

test('編輯按鈕：只有預約人能開視窗；待接單與已媒合都可，終態不行', async () => {
  const G = 'g4';
  const ch = fakeChannel('book4');
  const client = fakeClient(ch);
  const id = dbm.createOrder({ guildId: G, channelId: 'book4', bookerId: 'B', startTs: Date.now() + 3600_000, mapName: '地圖', channelInfo: '5', note: 'n', now: 0 });
  const msg = await ch.send(buildOrderMessage(dbm.getOrder(id)));
  const press = async (userId) => {
    const it = fakeInteraction(client, ch, msg, { customId: `order:edit:${id}`, userId, guildId: G });
    await handleOrderButton(it);
    return it.out;
  };
  assert.match((await press('X')).replied.content, /只有預約人/);
  const ok = await press('B');
  const json = ok.modal.toJSON();
  assert.deepEqual(json.components.map((r) => r.components[0].custom_id), ['when', 'map', 'channel', 'note']);
  assert.equal(json.components[1].components[0].value, '地圖', '預填原值');
  assert.doesNotMatch(json.title, /重新開單/);

  dbm.claimOrder(id, 'T', Date.now());
  const matched = await press('B');
  assert.match(matched.modal.toJSON().title, /改時間／地圖會重新開單/, '已媒合時提醒會重新開單');
  assert.match((await press('T')).replied.content, /只有預約人/, '接單人不能編輯');

  dbm.cancelOrder(id, 'B');
  assert.match((await press('B')).replied.content, /已經被取消/);
});

test('編輯送出（已媒合）：改時間 → 退回待接單、@ 原接單人、佈告欄新舊兩週同步；只改頻道 → 維持媒合', async () => {
  const G = 'g5';
  const ch = fakeChannel('book5');
  const bul = fakeChannel('bul5');
  const client = fakeClient(ch, bul);
  dbm.setGuildChannel(G, 'bulletin_channel_id', 'bul5');
  dbm.addRole(G, 'taker', 'roleT');

  // 真實預約單的時間都是整分鐘（由 HH:MM 輸入），測試資料也取整分鐘
  const startTs = Math.floor((Date.now() + 3 * 3600_000) / 60_000) * 60_000;
  const id = dbm.createOrder({ guildId: G, channelId: 'book5', bookerId: 'B', startTs, mapName: '地圖', channelInfo: '5', now: 0 });
  const msg = await ch.send(buildOrderMessage(dbm.getOrder(id)));
  dbm.setOrderMessageId(id, msg.id);
  dbm.claimOrder(id, 'T', Date.now());
  await syncBulletin(client, G, [], new Date());
  assert.match([...bul.store.values()][0].embeds[0].description, /<@B> ⇄ <@T>/);

  const submit = async (fields) => {
    const it = fakeInteraction(client, ch, msg, { customId: `order:editmodal:${id}`, userId: 'B', guildId: G });
    it.fields.getTextInputValue = (k) => fields[k] ?? '';
    await handleEditModal(it);
    await wait();
    return it.out;
  };
  const cur = dbm.getOrder(id);
  const whenOf = (ts) => formatMonthDayTime(new Date(ts));

  // 只改頻道與備註：仍是已媒合，通知接單人，佈告欄顯示新頻道
  let out = await submit({ when: whenOf(cur.start_ts), map: '地圖', channel: '88', note: '帶藥水' });
  assert.equal(dbm.getOrder(id).status, 'matched');
  assert.equal(dbm.getOrder(id).taker_id, 'T');
  assert.equal(out.updated.embeds[0].data.title, '✅ 預約成功，已有人接單');
  const chanPing = ch.sent.find((p) => p.content?.includes('更新了預約單') && p.content.includes('頻道／備註'));
  assert.ok(chanPing.allowedMentions.users.includes('T'));
  assert.match([...bul.store.values()][0].embeds[0].description, /CH88/);

  // 完全沒變：不重複通知
  const pingsBefore = ch.sent.length;
  await submit({ when: whenOf(cur.start_ts), map: '地圖', channel: '88', note: '帶藥水' });
  assert.equal(ch.sent.length, pingsBefore, '沒有實際變動就不發通知');

  // 改地圖：退回待接單，原接單人被 @，佈告欄清空
  out = await submit({ when: whenOf(cur.start_ts), map: '新地圖', channel: '88', note: '帶藥水' });
  const after = dbm.getOrder(id);
  assert.equal(after.status, 'open');
  assert.equal(after.taker_id, null);
  assert.equal(out.updated.embeds[0].data.title, '📋 預約單 · 等待接單');
  assert.equal(out.updated.components[0].components[0].data.label, '接單');
  const reopenPing = ch.sent.find((p) => p.content?.includes('已重新開放接單'));
  assert.ok(reopenPing.content.includes('<@T>') && reopenPing.allowedMentions.users.includes('T'));
  assert.match([...bul.store.values()][0].content, /尚無預約/);

  // 重新開放後 T 或別人可再接
  assert.equal(dbm.claimOrder(id, 'T', Date.now()), true);
});
