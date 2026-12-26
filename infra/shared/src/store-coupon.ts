import { z } from 'zod';

// ============================================
// 券发放反馈（CouponGrant / PointsNotice）—— 发放四段式模板：
// 发放 Issue → 触达 Touch → 领取 Claim → 到账/使用。
// ADMIN_BATCH 定向发券「不领不入账」：券实例不绑 claimedUserId，归属意图记在发放单，
// 用户领取（claim）时才绑 Coupon.claimedUserId。契约供 mall REST 用户端
// （/mall/coupon-grants/* 与 /mall/points-notices/*）与 admin 发放记录列表共用；
// 字段对齐 schema.prisma CouponGrant / PointsNotice。
// ============================================

/** 发放单来源通道（v1 收 ADMIN_BATCH；SIDEBAR 销售发卡不产发放单） */
export const CouponGrantSourceChannelSchema = z.enum(['ADMIN_BATCH']);
export type CouponGrantSourceChannel = z.infer<typeof CouponGrantSourceChannelSchema>;

/** 触达状态：PENDING 待触达 → POPPED 已弹窗 / NOTIFIED 已站外通知 → SKIPPED 用户关闭过 / CLAIMED */
export const CouponGrantTouchStatusSchema = z.enum([
  'PENDING',
  'POPPED',
  'NOTIFIED',
  'SKIPPED',
  'CLAIMED',
]);
export type CouponGrantTouchStatus = z.infer<typeof CouponGrantTouchStatusSchema>;

/** 领取状态（admin 发放记录派生列；存量无发放单的在账券无领取语义，为 null） */
export const CouponGrantClaimStatusSchema = z.enum(['PENDING', 'CLAIMED', 'EXPIRED']);
export type CouponGrantClaimStatus = z.infer<typeof CouponGrantClaimStatusSchema>;

/** 待领取券摘要（grants.pending 列表项；后端已过滤未过期未领取） */
export const CouponGrantSummarySchema = z.object({
  grantId: z.string().min(1),
  templateName: z.string().min(1),
  productName: z.string().min(1),
  displayPriceFen: z.number().int(),
  coverImage: z.string().nullable(),
  /** ISO 时间串 */
  expireAt: z.string().min(1),
});
export type CouponGrantSummary = z.infer<typeof CouponGrantSummarySchema>;

/** GET /mall/coupon-grants/pending 输出（subscribeTmplId：订阅消息模板 id，平台参数未配置时为 null） */
export const CouponGrantPendingOutputSchema = z.object({
  grants: z.array(CouponGrantSummarySchema),
  subscribeTmplId: z.string().min(1).nullable(),
});
export type CouponGrantPendingOutput = z.infer<typeof CouponGrantPendingOutputSchema>;

/** claim 入参：strict 拒绝未声明字段（REST 侧 grantId 在路径，schema 为契约事实） */
export const CouponGrantClaimInputSchema = z
  .object({
    grantId: z.string().min(1),
  })
  .strict();
export type CouponGrantClaimInput = z.infer<typeof CouponGrantClaimInputSchema>;

/** claim 输出：券摘要 + couponToken（「去使用」跳 redeem 页要带） */
export const CouponGrantClaimOutputSchema = CouponGrantSummarySchema.extend({
  couponId: z.string().min(1),
  couponToken: z.string().min(1),
  /** ISO 时间串 */
  claimedAt: z.string().min(1),
});
export type CouponGrantClaimOutput = z.infer<typeof CouponGrantClaimOutputSchema>;

/** 弹窗展示回执入参：strict（REST 侧 grantId 在路径，schema 为契约事实） */
export const CouponGrantDisplayedInputSchema = z
  .object({
    grantId: z.string().min(1),
  })
  .strict();
export type CouponGrantDisplayedInput = z.infer<typeof CouponGrantDisplayedInputSchema>;

/** admin 发放记录行新增字段（领取/触达列数据契约；存量无发放单的旧券三字段均可为 null） */
export const CouponGrantAdminRowSchema = z.object({
  claimStatus: CouponGrantClaimStatusSchema.nullable(),
  claimedUserName: z.string().nullable(),
  touchStatus: CouponGrantTouchStatusSchema.nullable(),
});
export type CouponGrantAdminRow = z.infer<typeof CouponGrantAdminRowSchema>;

// ============================================
// admin 定向批量发券（ADMIN_BATCH）—— grantBatch 契约。
// 单用户失败逐人跳过不整批失败；整批拒绝（模板不可用）由服务端抛错。
// ============================================

/** admin grantBatch 入参：单次上限 500，服务端去重去空 */
export const CouponGrantBatchInputSchema = z
  .object({
    templateId: z.string().min(1),
    userIds: z.array(z.string().min(1)).min(1).max(500),
  })
  .strict();
export type CouponGrantBatchInput = z.infer<typeof CouponGrantBatchInputSchema>;

/** grantBatch 单用户结果（couponToken 供成功后续追踪；failReason 标注跳过原因） */
export const CouponGrantBatchResultSchema = z.object({
  userId: z.string().min(1),
  ok: z.boolean(),
  couponToken: z.string().min(1).optional(),
  failReason: z.string().optional(),
  /** 该用户发放前已有未领取券（允许发放但提示运营） */
  hasPendingGrant: z.boolean().optional(),
});
export type CouponGrantBatchResult = z.infer<typeof CouponGrantBatchResultSchema>;

/** admin grantBatch 输出 */
export const CouponGrantBatchOutputSchema = z.object({
  results: z.array(CouponGrantBatchResultSchema),
  granted: z.number().int(),
  skipped: z.number().int(),
});
export type CouponGrantBatchOutput = z.infer<typeof CouponGrantBatchOutputSchema>;

// ============================================
// 积分到账通知（PointsNotice）—— GRANT_POINTS 静默入账的
// 「到账弹窗」承接契约，供 mall REST 用户端（/mall/points-notices/*）共用。
// ============================================

/** 到账通知项（delta/reason 取关联积分流水；createdAt 为 ISO 时间串） */
export const PointsNoticeItemSchema = z.object({
  noticeId: z.string().min(1),
  delta: z.number().int(),
  reason: z.string().min(1),
  createdAt: z.string().min(1),
});
export type PointsNoticeItem = z.infer<typeof PointsNoticeItemSchema>;

/** GET /mall/points-notices/pending 输出（touchStatus=PENDING，创建时间倒序） */
export const PointsNoticePendingOutputSchema = z.object({
  notices: z.array(PointsNoticeItemSchema),
});
export type PointsNoticePendingOutput = z.infer<typeof PointsNoticePendingOutputSchema>;

/** 展示回执入参：strict 空对象拒绝夹带字段（REST 侧 noticeId 在路径） */
export const PointsNoticeDisplayedInputSchema = z.object({}).strict();
export type PointsNoticeDisplayedInput = z.infer<typeof PointsNoticeDisplayedInputSchema>;
