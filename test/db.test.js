process.env.DB_PATH = ':memory:';
import test from 'node:test';
import assert from 'node:assert/strict';

const dbm = await import('../src/db/db.js');
const NOW = 1_800_000_000_000;
const FUTURE = NOW + 3600_000;

function newOrder(extra = {}) {
  return dbm.createOrder({ guildId: 'g', channelId: 'c', bookerId: 'booker', startTs: FUTURE, mapName: '地圖', now: NOW, ...extra });
}

test('接單先點先贏，且預約人不能接自己的單', () => {
  const id = newOrder();
  assert.equal(dbm.claimOrder(id, 'booker', NOW), false);
  assert.equal(dbm.claimOrder(id, 'A', NOW), true);
  assert.equal(dbm.claimOrder(id, 'B', NOW), false);
  const o = dbm.getOrder(id);
  assert.equal(o.status, 'matched');
  assert.equal(o.taker_id, 'A');
});

test('已過時間的單不能接', () => {
  const id = newOrder({ startTs: NOW - 1 });
  assert.equal(dbm.claimOrder(id, 'A', NOW), false);
});

test('退單：只有接單人、未開始、回到 open 後別人可再接', () => {
  const id = newOrder();
  dbm.claimOrder(id, 'A', NOW);
  assert.equal(dbm.withdrawOrder(id, 'B', NOW), false);
  assert.equal(dbm.withdrawOrder(id, 'A', FUTURE + 1), false); // 已過開始時間
  assert.equal(dbm.withdrawOrder(id, 'A', NOW), true);
  assert.equal(dbm.getOrder(id).status, 'open');
  assert.equal(dbm.getOrder(id).taker_id, null);
  assert.equal(dbm.claimOrder(id, 'B', NOW), true);
});

test('取消：只有預約人；待接單與已媒合都可，之後不可再接', () => {
  const id = newOrder();
  assert.equal(dbm.cancelOrder(id, 'A'), false);
  assert.equal(dbm.cancelOrder(id, 'booker'), true);
  assert.equal(dbm.claimOrder(id, 'A', NOW), false);
  assert.equal(dbm.cancelOrder(id, 'booker'), false);

  const id2 = newOrder();
  dbm.claimOrder(id2, 'A', NOW);
  assert.equal(dbm.cancelOrder(id2, 'booker'), true);
  assert.equal(dbm.getOrder(id2).status, 'cancelled');
});

test('編輯（待接單）：只有預約人，所有欄位都能改', () => {
  const id = newOrder();
  const patch = { startTs: FUTURE + 1000, mapName: '新地圖', channelInfo: '88', note: 'hi' };
  assert.equal(dbm.editOrderByBooker(id, 'A', patch, NOW).ok, false);
  const r = dbm.editOrderByBooker(id, 'booker', patch, NOW);
  assert.deepEqual(r, { ok: true, wasMatched: false, reopened: false, changed: true, previousTakerId: null });
  const o = dbm.getOrder(id);
  assert.equal(o.map_name, '新地圖');
  assert.equal(o.start_ts, FUTURE + 1000);
  assert.equal(o.status, 'open');
});

test('編輯（已媒合）：改時間或地圖 → 退回待接單、清掉接單人，並回報原接單人', () => {
  const id = newOrder({ channelInfo: '5', note: 'old' });
  dbm.claimOrder(id, 'T', NOW);

  const r1 = dbm.editOrderByBooker(id, 'booker', { startTs: FUTURE + 5000, mapName: '地圖', channelInfo: '5', note: 'old' }, NOW);
  assert.equal(r1.ok, true);
  assert.equal(r1.reopened, true);
  assert.equal(r1.previousTakerId, 'T');
  let o = dbm.getOrder(id);
  assert.equal(o.status, 'open');
  assert.equal(o.taker_id, null);
  assert.equal(o.start_ts, FUTURE + 5000);

  // 重新開放後別人（或原接單人）可以再接，這次改地圖
  assert.equal(dbm.claimOrder(id, 'T2', NOW), true);
  const r2 = dbm.editOrderByBooker(id, 'booker', { startTs: FUTURE + 5000, mapName: '另一張地圖', channelInfo: '5', note: 'old' }, NOW);
  assert.equal(r2.reopened, true);
  assert.equal(r2.previousTakerId, 'T2');
  assert.equal(dbm.getOrder(id).status, 'open');
});

test('編輯（已媒合）：只改頻道／備註 → 維持已媒合；完全沒變就回報 changed=false', () => {
  const id = newOrder({ channelInfo: '5', note: 'old' });
  dbm.claimOrder(id, 'T', NOW);
  const same = { startTs: FUTURE, mapName: '地圖', channelInfo: '5', note: 'old' };

  const noop = dbm.editOrderByBooker(id, 'booker', same, NOW);
  assert.deepEqual(noop, { ok: true, wasMatched: true, reopened: false, changed: false, previousTakerId: null });

  const r = dbm.editOrderByBooker(id, 'booker', { ...same, channelInfo: '88', note: 'new' }, NOW);
  assert.equal(r.ok, true);
  assert.equal(r.reopened, false);
  assert.equal(r.changed, true);
  const o = dbm.getOrder(id);
  assert.equal(o.status, 'matched');
  assert.equal(o.taker_id, 'T');
  assert.equal(o.channel_info, '88');
  assert.equal(o.note, 'new');
});

test('編輯：已開始、已取消、已過期的單不能編輯；非預約人不能編輯已媒合的單', () => {
  const id = newOrder();
  dbm.claimOrder(id, 'T', NOW);
  const patch = { startTs: FUTURE + 1, mapName: 'x', channelInfo: null, note: null };
  assert.equal(dbm.editOrderByBooker(id, 'T', patch, NOW).ok, false, '接單人不能編輯');
  assert.equal(dbm.editOrderByBooker(id, 'booker', patch, FUTURE + 1).ok, false, '時間已到');
  dbm.cancelOrder(id, 'booker');
  assert.equal(dbm.editOrderByBooker(id, 'booker', patch, NOW).ok, false, '已取消');
});

test('設定頻道：僅當事人且已媒合', () => {
  const id = newOrder();
  assert.equal(dbm.setOrderChannelInfo(id, 'booker', '88'), false); // 尚未媒合
  dbm.claimOrder(id, 'A', NOW);
  assert.equal(dbm.setOrderChannelInfo(id, 'stranger', '88'), false);
  assert.equal(dbm.setOrderChannelInfo(id, 'A', '88'), true);
  assert.equal(dbm.getOrder(id).channel_info, '88');
  assert.equal(dbm.setOrderChannelInfo(id, 'booker', null), true);
  assert.equal(dbm.getOrder(id).channel_info, null);
});

test('逾時狀態轉換是原子的，只會處理一次', () => {
  const id = newOrder({ startTs: NOW - 10 });
  assert.equal(dbm.listDueOpenOrders(NOW).some((o) => o.id === id), true);
  assert.equal(dbm.expireOrder(id), true);
  assert.equal(dbm.expireOrder(id), false);

  const id2 = newOrder({ startTs: NOW + 5 });
  dbm.claimOrder(id2, 'A', NOW);
  assert.equal(dbm.listStartedMatchedOrders(NOW).some((o) => o.id === id2), false);
  assert.equal(dbm.listStartedMatchedOrders(NOW + 10).some((o) => o.id === id2), true);
  assert.equal(dbm.finishOrder(id2), true);
  assert.equal(dbm.finishOrder(id2), false);
});

test('身分組可設定多個、重複新增與移除', () => {
  assert.equal(dbm.addRole('g', 'booker', 'r1'), true);
  assert.equal(dbm.addRole('g', 'booker', 'r1'), false);
  assert.equal(dbm.addRole('g', 'booker', 'r2'), true);
  assert.deepEqual(dbm.listRoles('g', 'booker'), ['r1', 'r2']);
  assert.deepEqual(dbm.listRoles('g', 'taker'), []);
  assert.equal(dbm.removeRole('g', 'booker', 'r1'), true);
  assert.equal(dbm.removeRole('g', 'booker', 'r1'), false);
  assert.deepEqual(dbm.listRoles('g', 'booker'), ['r2']);
});
