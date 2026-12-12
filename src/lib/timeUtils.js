import { getTaipeiToday, pad2, WEEKDAY_CHARS } from './weekUtils.js';

const TW_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 台灣日曆日期 (y, m, d) + 時分 → 真實毫秒時間戳。 */
export function taipeiToTs(y, m, d, hour, minute) {
  return Date.UTC(y, m - 1, d, hour, minute) - TW_OFFSET_MS;
}

/** 'YYYY-MM-DD' 日期鍵 + 'HH:MM' → 毫秒時間戳，格式不合回傳 null。 */
export function buildStartTs(dateKey, timeText) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  const t = parseTime(timeText);
  if (!m || !t) return null;
  return taipeiToTs(Number(m[1]), Number(m[2]), Number(m[3]), t.hour, t.minute);
}

/** 固定格式 HH:MM（24 小時制）。接受全形冒號與單位數小時，其餘一律拒絕。 */
export function parseTime(text) {
  const m = /^(\d{1,2})[:：](\d{2})$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

/**
 * 預約日期選項：今天起連續 7 天（台灣日期），避免選到已過去的日期。
 * 每個選項 { key: 'YYYY-MM-DD', label: '12/12 (六) 今天' }。
 */
export function rollingDateOptions(now = new Date(), days = 7) {
  const { y, m, d } = getTaipeiToday(now);
  const options = [];
  for (let i = 0; i < days; i++) {
    const dt = new Date(Date.UTC(y, m - 1, d + i));
    const key = `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
    const suffix = i === 0 ? ' 今天' : i === 1 ? ' 明天' : '';
    options.push({
      key,
      label: `${pad2(dt.getUTCMonth() + 1)}/${pad2(dt.getUTCDate())} (${WEEKDAY_CHARS[dt.getUTCDay()]})${suffix}`,
    });
  }
  return options;
}

/**
 * 編輯用：「MM/DD HH:MM」→ 毫秒時間戳。未給年份，取今年；若結果比現在早超過 30 天，視為跨年取明年。
 * 格式不合或日期不存在（如 02/30）回傳 null。
 */
export function parseMonthDayTime(text, now = new Date()) {
  const m = /^(\d{1,2})[/／](\d{1,2})\s+(\d{1,2}[:：]\d{2})$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const month = Number(m[1]);
  const day = Number(m[2]);
  const t = parseTime(m[3]);
  if (!t || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const { y } = getTaipeiToday(now);
  const build = (year) => {
    const check = new Date(Date.UTC(year, month - 1, day));
    if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null; // 日期不存在
    return taipeiToTs(year, month, day, t.hour, t.minute);
  };
  let ts = build(y);
  if (ts !== null && ts < now.getTime() - 30 * 24 * 60 * 60 * 1000) ts = build(y + 1);
  return ts;
}
