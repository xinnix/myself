import { Module } from '@nestjs/common';
import { WecomModule } from '../wecom/module';
import { WechatModule } from '../wechat/wechat.module';
import { CouponGrantService } from './services/coupon-grant.service';
import { CouponGrantNotifyService } from './services/coupon-grant-notify.service';

/**
 * 兑换卡模块（M4）。
 *
 * admin tRPC 路由（trpc/coupon.router.ts）基于 ctx.prisma；
 * 发卡/兑换服务分别挂在 sidebar（SidebarCouponService）与 mall（CouponService）。
 * 本模块承载券发放反馈闭环的领取语义层：CouponGrantService（用户侧
 * pending/claim/displayed + admin grantToUsers 批量发放，经 trpc.ts setter 注册）
 * 与 CouponGrantNotifyService（KF 窗口卡片 + 订阅消息双通道站外通知）。
 * 用户侧 REST 端点在 mall 控制器（复用 MallController 鉴权模式）。
 * 依赖 WecomModule/WechatModule 仅取其 API 客户端（无消息通道环）。
 */
@Module({
  imports: [WecomModule, WechatModule],
  providers: [CouponGrantService, CouponGrantNotifyService],
  exports: [CouponGrantService, CouponGrantNotifyService],
})
export class CouponModule {}
