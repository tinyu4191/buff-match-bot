import { listRoles } from '../db/db.js';

/** GuildMember 或 API 原始 member（roles 為陣列）都能處理。 */
export function memberRoleIds(member) {
  const roles = member?.roles;
  if (!roles) return [];
  return Array.isArray(roles) ? roles : [...roles.cache.keys()];
}

export function hasAnyRole(member, roleIds) {
  const mine = new Set(memberRoleIds(member));
  return roleIds.some((id) => mine.has(id));
}

/**
 * 檢查成員是否有 booker / taker 資格。
 * 回傳 { ok: true } 或 { ok: false, reason }。尚未設定任何身分組時一律拒絕（寧可擋住也不要預設全開）。
 */
export function checkRole(guildId, member, roleType) {
  const label = roleType === 'booker' ? '預約' : '接單';
  const roleIds = listRoles(guildId, roleType);
  if (roleIds.length === 0) {
    return { ok: false, reason: `管理員尚未設定可${label}的身分組，請管理員使用 \`/setup add-role\` 設定。` };
  }
  if (!hasAnyRole(member, roleIds)) {
    return { ok: false, reason: `你沒有${label}資格，需要以下任一身分組：${roleIds.map((id) => `<@&${id}>`).join('、')}` };
  }
  return { ok: true };
}
