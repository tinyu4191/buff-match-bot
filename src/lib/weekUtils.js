// 週期與時間計算一律用 Asia/Taipei (UTC+8, 無日光節約)，與主機時區無關。
// 週期定義與突襲王機器人一致：週二 00:00 ～ 下週一 24:00。
const TW_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const WEEKDAY_CHARS = ['日', '一', '二', '三', '四', '五', '六'];

// 平移後用 getUTC* 讀到的就是台灣當地時間各欄位。
function toTaipeiShifted(date) {
  return new Date(date.getTime() + TW_OFFSET_MS);
}

export function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatDateKey(shiftedUtcDate) {
  return `${shiftedUtcDate.getUTCFullYear()}-${pad2(shiftedUtcDate.getUTCMonth() + 1)}-${pad2(shiftedUtcDate.getUTCDate())}`;
}

/** 包含 `date` 的那一週，其週二的 YYYY-MM-DD（台灣）。 */
export function getWeekStartKey(date) {
  const tw = toTaipeiShifted(date);
  const daysSinceTuesday = (tw.getUTCDay() - 2 + 7) % 7;
  return formatDateKey(new Date(Date.UTC(tw.getUTCFullYear(), tw.getUTCMonth(), tw.getUTCDate() - daysSinceTuesday)));
}

/** 該週週二 00:00（台灣）對應的真實毫秒時間戳。 */
export function weekStartMs(weekStartKey) {
  const [y, m, d] = weekStartKey.split('-').map(Number);
  return Date.UTC(y, m - 1, d) - TW_OFFSET_MS;
}

/** 下一週週二 00:00（排除邊界）的毫秒時間戳。 */
export function weekEndMs(weekStartKey) {
  return weekStartMs(weekStartKey) + 7 * DAY_MS;
}

export function shiftWeekKey(weekStartKey, weeks) {
  const [y, m, d] = weekStartKey.split('-').map(Number);
  return formatDateKey(new Date(Date.UTC(y, m - 1, d + weeks * 7)));
}

/** "08/18 (二) ～ 08/24 (一)" */
export function getWeekRangeLabel(weekStartKey) {
  const [y, m, d] = weekStartKey.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, d));
  const end = new Date(start.getTime() + 6 * DAY_MS);
  const fmt = (dt) => `${pad2(dt.getUTCMonth() + 1)}/${pad2(dt.getUTCDate())}`;
  return `${fmt(start)} (二) ～ ${fmt(end)} (一)`;
}

/** "08/20 (三)" */
export function formatTaipeiDateHeader(date) {
  const tw = toTaipeiShifted(date);
  return `${pad2(tw.getUTCMonth() + 1)}/${pad2(tw.getUTCDate())} (${WEEKDAY_CHARS[tw.getUTCDay()]})`;
}

/** "20:00" */
export function formatTaipeiTime(date) {
  const tw = toTaipeiShifted(date);
  return `${pad2(tw.getUTCHours())}:${pad2(tw.getUTCMinutes())}`;
}

/** "12/15 (二) 21:00" */
export function formatTaipeiDateTime(date) {
  return `${formatTaipeiDateHeader(date)} ${formatTaipeiTime(date)}`;
}

/** 今天的台灣日期 { y, m, d }。 */
export function getTaipeiToday(now = new Date()) {
  const tw = toTaipeiShifted(now);
  return { y: tw.getUTCFullYear(), m: tw.getUTCMonth() + 1, d: tw.getUTCDate() };
}

/** 距離下一個台灣 00:00 的毫秒數。 */
export function msUntilNextTaipeiMidnight(now = new Date()) {
  const tw = toTaipeiShifted(now);
  const nextMidnightTaipei = Date.UTC(tw.getUTCFullYear(), tw.getUTCMonth(), tw.getUTCDate() + 1);
  return nextMidnightTaipei - TW_OFFSET_MS - now.getTime();
}

/** "12/15 21:00"（編輯視窗預填用，與 parseMonthDayTime 互為反向）。 */
export function formatMonthDayTime(date) {
  const tw = toTaipeiShifted(date);
  return `${pad2(tw.getUTCMonth() + 1)}/${pad2(tw.getUTCDate())} ${pad2(tw.getUTCHours())}:${pad2(tw.getUTCMinutes())}`;
}
