import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTime, rollingDateOptions, buildStartTs, parseMonthDayTime } from '../src/lib/timeUtils.js';
import { getWeekStartKey, weekStartMs, weekEndMs, getWeekRangeLabel, formatTaipeiDateTime, formatMonthDayTime } from '../src/lib/weekUtils.js';

test('parseTime 只接受 HH:MM', () => {
  assert.deepEqual(parseTime('21:30'), { hour: 21, minute: 30 });
  assert.deepEqual(parseTime(' 9:05 '), { hour: 9, minute: 5 });
  assert.deepEqual(parseTime('21：30'), { hour: 21, minute: 30 }); // 全形冒號
  for (const bad of ['', '2130', '24:00', '12:60', '9pm', '12:5', 'ab:cd', null]) assert.equal(parseTime(bad), null, String(bad));
});

test('日期選項：台灣今天起連續 7 天', () => {
  // 2026-12-12 08:30 台灣（週六）
  const opts = rollingDateOptions(new Date('2026-12-12T00:30:00Z'));
  assert.equal(opts.length, 7);
  assert.equal(opts[0].key, '2026-12-12');
  assert.equal(opts[0].label, '12/12 (六) 今天');
  assert.equal(opts[1].label, '12/13 (日) 明天');
  assert.equal(opts[6].key, '2026-12-18');
});

test('日期選項以台灣日期為準：UTC 還是前一天但台灣已跨日', () => {
  const opts = rollingDateOptions(new Date('2026-12-12T17:00:00Z')); // 台灣 12/13 01:00
  assert.equal(opts[0].key, '2026-12-13');
});

test('日期選項跨年', () => {
  const opts = rollingDateOptions(new Date('2026-12-29T04:00:00Z'));
  assert.deepEqual(opts.map((o) => o.key), ['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04']);
});

test('buildStartTs 為台灣時間', () => {
  const ts = buildStartTs('2026-12-15', '21:30');
  assert.equal(new Date(ts).toISOString(), '2026-12-15T13:30:00.000Z');
  assert.equal(formatTaipeiDateTime(new Date(ts)), '12/15 (二) 21:30');
  assert.equal(buildStartTs('2026-12-15', '25:00'), null);
});

test('parseMonthDayTime：格式、不存在的日期、跨年', () => {
  const now = new Date('2026-12-12T00:30:00Z');
  assert.equal(new Date(parseMonthDayTime('12/15 21:30', now)).toISOString(), '2026-12-15T13:30:00.000Z');
  assert.equal(parseMonthDayTime('02/30 10:00', now), null);
  assert.equal(parseMonthDayTime('13/01 10:00', now), null);
  assert.equal(parseMonthDayTime('hello', now), null);
  // 12 月編輯成 01/02 → 明年
  assert.equal(new Date(parseMonthDayTime('01/02 10:00', now)).toISOString(), '2027-01-02T02:00:00.000Z');
  // 與預填格式互為反向
  const ts = buildStartTs('2026-12-15', '09:05');
  assert.equal(formatMonthDayTime(new Date(ts)), '12/15 09:05');
  assert.equal(parseMonthDayTime(formatMonthDayTime(new Date(ts)), now), ts);
});

test('週期為週二 00:00 ～ 下週一（台灣）', () => {
  assert.equal(getWeekStartKey(new Date('2026-12-12T00:30:00Z')), '2026-12-08'); // 週六
  assert.equal(getWeekStartKey(new Date('2026-12-14T15:59:00Z')), '2026-12-08'); // 週一 23:59 台灣
  assert.equal(getWeekStartKey(new Date('2026-12-14T16:00:00Z')), '2026-12-15'); // 週二 00:00 台灣
  assert.equal(getWeekRangeLabel('2026-12-08'), '12/08 (二) ～ 12/14 (一)');
  assert.equal(weekEndMs('2026-12-08'), weekStartMs('2026-12-15'));
});
