/**
 * 定向发券（ADMIN_BATCH 通道）契约与纯逻辑。
 * 契约见 @myself/shared store-coupon.ts：coupon.grantBatch。
 * 独立成文件以保组件文件 fast-refresh 合规（仅导出组件）。
 */

/** grantBatch 逐人结果行（shared 契约） */
export interface GrantResultItem {
  userId: string;
  ok: boolean;
  couponToken?: string;
  /** 服务端逐人跳过原因（GrantSkipError message 直传）；已知原因走 FAIL_REASON_TEXT 映射 */
  failReason?: string;
  hasPendingGrant?: boolean;
}

/** grantBatch 输出（shared 契约） */
export interface GrantBatchOutput {
  results: GrantResultItem[];
  granted: number;
  skipped: number;
}

/** ACTIVE 模板下拉项（coupon.template.getMany 裁剪视图，剩余口径与模板列表「已发/上限」一致） */
export interface ActiveTemplateOption {
  id: string;
  name: string;
  totalCount: number | null;
  _count?: { coupons: number };
}

/** 单次发放上限（服务端同限，前端预检先行截断） */
export const MAX_BATCH_USERS = 500;

/** userId 清单分隔符：空白（含换行）/ 逗号 / 全角逗号 / 顿号 */
export const USER_ID_SEPARATOR = /[\s,，、]+/;

/** 已知失败原因中文映射（未知 failReason 由调用方原文兜底显示） */
export const FAIL_REASON_TEXT: Record<string, string> = {
  USER_NOT_FOUND: '用户不存在',
  TEMPLATE_LIMIT: '模板发放上限不足',
};

/** 解析 userId 清单：按分隔符拆分、去空、保序去重 */
export function parseUserIds(raw: string): string[] {
  const seen = new Set<string>();
  for (const part of raw.split(USER_ID_SEPARATOR)) {
    const id = part.trim();
    if (id) seen.add(id);
  }
  return [...seen];
}
