import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import {
  CompleteRetailFollowUpSchema,
  CompleteRetailOutreachTaskSchema,
  CreateReturnOrderSchema,
  CreateStaffOrderSchema,
  CreateStockInterestSchema,
  CreateStocktakeSchema,
  CreateTryOnFeedbackSchema,
  ReceiveTransferSchema,
  StaffLoginSchema,
  StaffOfflinePaySchema,
  StaffRedeemSchema,
} from '@myself/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { getOrderService, getWechatService } from '../../../trpc/trpc';
import { PerformanceService } from '../services/performance.service';
import { RetailFollowUpService } from '../services/follow-up.service';
import { TryOnService } from '../services/try-on.service';
import { StockInterestService } from '../services/stock-interest.service';
import { OutreachTaskService } from '../services/outreach-task.service';
import { StaffAuthGuard } from './staff-auth.guard';
import { StaffService, type StaffPrincipal } from '../services/staff.service';
import { TransferService } from '../services/transfer.service';
import { ReturnOrderService } from '../services/return-order.service';
import { StocktakeService } from '../services/stocktake.service';

function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new BadRequestException(
      first?.path?.length
        ? `${first.path.join('.')}: ${first.message}`
        : (first?.message ?? '参数错误'),
    );
  }
  return result.data;
}

const staffPickSchema = z
  .object({
    itemId: z.string().min(1).optional(),
    pickedQty: z.number().int().min(0).optional(),
    skuCode: z.string().trim().min(1).optional(),
    delta: z.number().int().optional(),
  })
  .refine((v) => (v.itemId && v.pickedQty !== undefined) || v.skuCode, {
    message: '请提供 itemId+pickedQty 或 skuCode',
  });

const cancelOrderSchema = z.object({ reason: z.string().trim().max(200).optional() }).optional();

/**
 * 员工端 REST（评估 §4.3 / §6）：uni-app 一律走 REST，不进管理端 tRPC。
 * 身份走 D2 兜底（邀请码 + 员工本人微信绑定）；动作范围按 token 里的所属门店裁剪。
 */
@Controller('retail/staff')
export class StaffController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly staffService: StaffService,
    private readonly transferService: TransferService,
    private readonly performanceService: PerformanceService,
    private readonly followUpService: RetailFollowUpService,
    private readonly tryOnService: TryOnService,
    private readonly stockInterestService: StockInterestService,
    private readonly outreachTaskService: OutreachTaskService,
    private readonly returnOrderService: ReturnOrderService,
    private readonly stocktakeService: StocktakeService,
  ) {}

  // ─── 登录 / 绑定（无需登录）─────────────────────────────────

  @Post('invite/redeem')
  async redeemInvite(@Body() body: unknown) {
    return this.staffService.redeemInvite(parse(StaffRedeemSchema, body));
  }

  @Post('login')
  async login(@Body() body: unknown) {
    return this.staffService.login(parse(StaffLoginSchema, body));
  }

  @Get('me')
  @UseGuards(StaffAuthGuard)
  async me(@Req() req: any) {
    const staff = req.staff as StaffPrincipal;
    return this.staffService.me(staff.employeeId);
  }

  // ─── 扫码查 SKU（开单/拣货用）───────────────────────────────

  @Get('sku/:skuCode')
  @UseGuards(StaffAuthGuard)
  async lookupSku(@Req() req: any, @Param('skuCode') skuCode: string) {
    const staff = req.staff as StaffPrincipal;
    const code = decodeURIComponent(skuCode);
    const sku = await this.prisma.productSku.findFirst({
      where: { skuCode: code, deletedAt: null },
      select: {
        id: true,
        skuCode: true,
        color: true,
        size: true,
        status: true,
        priceFen: true,
        isPlaceholder: true,
        product: {
          select: {
            id: true,
            name: true,
            styleNo: true,
            priceFen: true,
            status: true,
            deletedAt: true,
          },
        },
      },
    });
    if (!sku || sku.isPlaceholder || sku.product.deletedAt) {
      throw new NotFoundException(`吊牌码 ${code} 不存在`);
    }
    if (sku.status !== 'ACTIVE' || sku.product.status !== 'ACTIVE') {
      throw new BadRequestException(`吊牌码 ${code} 对应商品未上架`);
    }
    const balance = staff.storeId
      ? await this.prisma.stockBalance.findUnique({
          where: { locationId_skuId: { locationId: staff.storeId, skuId: sku.id } },
          select: { quantity: true },
        })
      : null;
    return {
      id: sku.id,
      productId: sku.product.id,
      skuCode: sku.skuCode,
      productName: sku.product.name,
      styleNo: sku.product.styleNo,
      color: sku.color,
      size: sku.size,
      priceFen: sku.priceFen ?? sku.product.priceFen,
      storeQuantity: balance?.quantity ?? 0,
    };
  }

  // ─── 调拨：拣货 / 发货 / 收货 ────────────────────────────────

  @Get('transfers')
  @UseGuards(StaffAuthGuard)
  async listTransfers(@Req() req: any, @Query('status') status?: string) {
    const staff = req.staff as StaffPrincipal;
    if (!staff.storeId) return [];
    const allowed = ['DRAFT', 'PICKING', 'SHIPPED', 'RECEIVED', 'CLOSED', 'CANCELLED'];
    const parsedStatus = status && allowed.includes(status) ? (status as any) : undefined;
    return this.transferService.listForLocation(staff.storeId, parsedStatus);
  }

  private async assertTransferFromStaffStore(staff: StaffPrincipal, transferId: string) {
    if (!staff.storeId || staff.store?.type !== 'WAREHOUSE') {
      throw new ForbiddenException('只有总仓员工可以拣货/发货');
    }
    const transfer = await this.prisma.stockTransfer.findUnique({
      where: { id: transferId },
      select: { fromLocationId: true },
    });
    if (!transfer) throw new NotFoundException('调拨单不存在');
    if (transfer.fromLocationId !== staff.storeId) {
      throw new ForbiddenException('该调拨单不是从您所属总仓发出');
    }
  }

  private async assertTransferToStaffStore(staff: StaffPrincipal, transferId: string) {
    if (!staff.storeId || staff.store?.type !== 'SHOP') {
      throw new ForbiddenException('只有门店员工可以确认收货');
    }
    const transfer = await this.prisma.stockTransfer.findUnique({
      where: { id: transferId },
      select: { toLocationId: true },
    });
    if (!transfer) throw new NotFoundException('调拨单不存在');
    if (transfer.toLocationId !== staff.storeId) {
      throw new ForbiddenException('该调拨单不是调入您所属门店');
    }
  }

  @Post('transfers/:id/pick')
  @UseGuards(StaffAuthGuard)
  async pickTransfer(@Req() req: any, @Param('id') id: string, @Body() body: unknown) {
    const staff = req.staff as StaffPrincipal;
    await this.assertTransferFromStaffStore(staff, id);
    const input = parse(staffPickSchema, body);
    const operator = { type: 'EMPLOYEE' as const, id: staff.employeeId };
    if (input.itemId && input.pickedQty !== undefined) {
      return this.transferService.setPicked(
        id,
        { itemId: input.itemId, pickedQty: input.pickedQty },
        operator,
      );
    }
    return this.transferService.pickBySkuCode(id, input.skuCode!, input.delta ?? 1, operator);
  }

  @Post('transfers/:id/pick-all')
  @UseGuards(StaffAuthGuard)
  async pickAllTransfer(@Req() req: any, @Param('id') id: string) {
    const staff = req.staff as StaffPrincipal;
    await this.assertTransferFromStaffStore(staff, id);
    return this.transferService.pickAll(id, { type: 'EMPLOYEE', id: staff.employeeId });
  }

  @Post('transfers/:id/ship')
  @UseGuards(StaffAuthGuard)
  async shipTransfer(@Req() req: any, @Param('id') id: string) {
    const staff = req.staff as StaffPrincipal;
    await this.assertTransferFromStaffStore(staff, id);
    return this.transferService.ship(id, { type: 'EMPLOYEE', id: staff.employeeId });
  }

  @Post('transfers/:id/receive')
  @UseGuards(StaffAuthGuard)
  async receiveTransfer(@Req() req: any, @Param('id') id: string, @Body() body: unknown) {
    const staff = req.staff as StaffPrincipal;
    await this.assertTransferToStaffStore(staff, id);
    const input = parse(ReceiveTransferSchema, body);
    return this.transferService.receive(id, input, {
      type: 'EMPLOYEE',
      id: staff.employeeId,
    });
  }

  // ─── 门店扫码开单 / 线下收款 / 交付 / 取消 ────────────────────

  private assertShopStore(staff: StaffPrincipal) {
    if (!staff.storeId || !staff.store) {
      throw new BadRequestException('您尚未分配所属门店，请联系管理员');
    }
    if (staff.store.type !== 'SHOP') {
      throw new ForbiddenException('只有门店员工可以开单');
    }
    if (staff.store.status !== 'ACTIVE') {
      throw new BadRequestException('门店已停业，无法开单');
    }
    return staff.storeId;
  }

  private async findStoreOrder(staff: StaffPrincipal, orderId: string) {
    const storeId = this.assertShopStore(staff);
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        orderNo: true,
        source: true,
        storeId: true,
        status: true,
        totalAmountFen: true,
      },
    });
    if (!order) throw new NotFoundException('订单不存在');
    if (order.source !== 'STORE' || order.storeId !== storeId) {
      throw new ForbiddenException('无权操作该门店订单');
    }
    return order;
  }

  @Get('orders')
  @UseGuards(StaffAuthGuard)
  async listOrders(@Req() req: any, @Query('status') status?: string) {
    const staff = req.staff as StaffPrincipal;
    if (!staff.storeId) return [];
    const allowed = ['PENDING', 'PAID', 'COMPLETED', 'CANCELLED', 'REFUNDED'];
    const where: any = { source: 'STORE', storeId: staff.storeId };
    if (status && allowed.includes(status)) where.status = status;
    const orders = await this.prisma.order.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        salesEmployee: { select: { id: true, name: true } },
        user: { select: { id: true, nickname: true, username: true } },
        items: {
          include: {
            product: { select: { id: true, name: true, styleNo: true } },
            sku: { select: { id: true, skuCode: true, color: true, size: true } },
            returnItems: { select: { quantity: true } },
          },
        },
      },
    });
    return orders.map((o) => ({
      ...o,
      items: o.items.map((item) => {
        const returnedQty = item.returnItems.reduce((sum, r) => sum + r.quantity, 0);
        return {
          ...item,
          returnedQty,
          returnableQty: item.skuId ? Math.max(0, item.quantity - returnedQty) : 0,
        };
      }),
    }));
  }

  @Post('orders')
  @UseGuards(StaffAuthGuard)
  async createOrder(@Req() req: any, @Body() body: unknown) {
    const staff = req.staff as StaffPrincipal;
    const storeId = this.assertShopStore(staff);
    const input = parse(CreateStaffOrderSchema, body);

    const codes = [...new Set(input.items.map((i) => i.skuCode))];
    const skus = await this.prisma.productSku.findMany({
      where: { skuCode: { in: codes }, deletedAt: null },
      select: {
        id: true,
        skuCode: true,
        productId: true,
        status: true,
        isPlaceholder: true,
        product: { select: { status: true, deletedAt: true } },
      },
    });
    const skuMap = new Map(skus.map((s) => [s.skuCode, s]));
    const items = input.items.map((item) => {
      const sku = skuMap.get(item.skuCode);
      if (!sku || sku.isPlaceholder || sku.product.deletedAt) {
        throw new BadRequestException(`吊牌码 ${item.skuCode} 不存在`);
      }
      if (sku.status !== 'ACTIVE' || sku.product.status !== 'ACTIVE') {
        throw new BadRequestException(`吊牌码 ${item.skuCode} 对应商品未上架`);
      }
      return { productId: sku.productId, skuId: sku.id, quantity: item.quantity };
    });

    // 销售员工 = 当前登录员工（只认扫码开单的人，绝不从请求体取）
    return getOrderService().createStoreOrder({
      storeId,
      items,
      salesEmployeeId: staff.employeeId,
      createdById: undefined,
    });
  }

  @Post('orders/:id/claim-qr')
  @UseGuards(StaffAuthGuard)
  async claimQr(@Req() req: any, @Param('id') id: string) {
    const staff = req.staff as StaffPrincipal;
    const order = await this.findStoreOrder(staff, id);
    if (order.status !== 'PENDING') {
      throw new BadRequestException(`订单状态为 ${order.status}，无法生成领取码`);
    }
    const scene = `o=${order.orderNo}`;
    try {
      const buffer = await getWechatService().generateMiniProgramCode(
        scene,
        'pages/order/confirm/index',
      );
      return { base64: buffer.toString('base64'), scene, error: null };
    } catch (err: any) {
      // 小程序 appId / 商户号尚未配置时降级为订单号展示（不阻塞本地与线下收款）
      return {
        base64: null,
        scene,
        error: err?.message ?? '生成小程序码失败（请检查小程序 AppID 配置）',
      };
    }
  }

  @Post('orders/:id/offline-pay')
  @UseGuards(StaffAuthGuard)
  async offlinePay(@Req() req: any, @Param('id') id: string, @Body() body: unknown) {
    const staff = req.staff as StaffPrincipal;
    await this.findStoreOrder(staff, id);
    const input = parse(StaffOfflinePaySchema, body);
    const order = await getOrderService().markOfflinePaid(
      id,
      input.method,
      input.receivedAmountFen,
      { type: 'EMPLOYEE', id: staff.employeeId },
    );
    return this.findOrderDetail(id);
  }

  @Post('orders/:id/deliver')
  @UseGuards(StaffAuthGuard)
  async deliver(@Req() req: any, @Param('id') id: string) {
    const staff = req.staff as StaffPrincipal;
    await this.findStoreOrder(staff, id);
    await getOrderService().confirmDelivery(id);
    return this.findOrderDetail(id);
  }

  @Post('orders/:id/cancel')
  @UseGuards(StaffAuthGuard)
  async cancelOrder(@Req() req: any, @Param('id') id: string, @Body() body: unknown) {
    const staff = req.staff as StaffPrincipal;
    await this.findStoreOrder(staff, id);
    const input = parse(cancelOrderSchema, body);
    await getOrderService().cancelPendingStoreOrder(id, input?.reason, {
      type: 'EMPLOYEE',
      id: staff.employeeId,
    });
    return this.findOrderDetail(id);
  }

  private async findOrderDetail(orderId: string) {
    return this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        salesEmployee: { select: { id: true, name: true } },
        store: { select: { id: true, name: true } },
        items: {
          include: {
            product: { select: { id: true, name: true, styleNo: true } },
            sku: { select: { id: true, skuCode: true, color: true, size: true } },
          },
        },
      },
    });
  }

  // ─── M4 连接：试穿反馈 / 回访任务 ─────────────────────────────

  @Get('try-ons')
  @UseGuards(StaffAuthGuard)
  async listTryOns(@Req() req: any) {
    const staff = req.staff as StaffPrincipal;
    return this.tryOnService.listForStaff({ storeId: staff.storeId });
  }

  @Post('try-ons')
  @UseGuards(StaffAuthGuard)
  async createTryOn(@Req() req: any, @Body() body: unknown) {
    const staff = req.staff as StaffPrincipal;
    if (!staff.storeId) throw new BadRequestException('您尚未分配所属门店，请联系管理员');
    const input = parse(CreateTryOnFeedbackSchema, body);
    return this.tryOnService.createForStaff(
      { employeeId: staff.employeeId, storeId: staff.storeId },
      input,
    );
  }

  @Get('followups')
  @UseGuards(StaffAuthGuard)
  async listFollowUps(@Req() req: any, @Query('status') status?: string) {
    const staff = req.staff as StaffPrincipal;
    return this.followUpService.listForStaff(staff.employeeId, { status });
  }

  @Post('followups/:id/complete')
  @UseGuards(StaffAuthGuard)
  async completeFollowUp(@Req() req: any, @Param('id') id: string, @Body() body: unknown) {
    const staff = req.staff as StaffPrincipal;
    const input = parse(CompleteRetailFollowUpSchema, body);
    return this.followUpService.completeForStaff(id, staff.employeeId, input.action);
  }

  // ─── M5 复购经营：缺货登记 / 复购任务（只记录本人确认，不自动发送）──────

  @Get('stock-interests')
  @UseGuards(StaffAuthGuard)
  async listStockInterests(@Req() req: any) {
    const staff = req.staff as StaffPrincipal;
    return this.stockInterestService.listForStaff({ storeId: staff.storeId });
  }

  @Post('stock-interests')
  @UseGuards(StaffAuthGuard)
  async createStockInterest(@Req() req: any, @Body() body: unknown) {
    const staff = req.staff as StaffPrincipal;
    const input = parse(CreateStockInterestSchema, body);
    return this.stockInterestService.createForStaff(
      { employeeId: staff.employeeId, storeId: staff.storeId },
      input,
    );
  }

  @Get('outreach-tasks')
  @UseGuards(StaffAuthGuard)
  async listOutreachTasks(@Req() req: any, @Query('status') status?: string) {
    const staff = req.staff as StaffPrincipal;
    return this.outreachTaskService.listForStaff(staff.employeeId, { status });
  }

  @Post('outreach-tasks/:id/complete')
  @UseGuards(StaffAuthGuard)
  async completeOutreachTask(@Req() req: any, @Param('id') id: string, @Body() body: unknown) {
    const staff = req.staff as StaffPrincipal;
    const input = parse(CompleteRetailOutreachTaskSchema, body);
    return this.outreachTaskService.completeForStaff(
      id,
      staff.employeeId,
      input.action,
      input.sentMessage,
    );
  }

  // ─── M3 后续：退换货 / 盘点 ─────────────────────────────────

  @Get('returns')
  @UseGuards(StaffAuthGuard)
  async listReturns(@Req() req: any) {
    const staff = req.staff as StaffPrincipal;
    if (!staff.storeId) return { items: [], total: 0, page: 1, pageSize: 20, totalPages: 0 };
    return this.returnOrderService.listForStaff(staff.storeId);
  }

  @Post('returns')
  @UseGuards(StaffAuthGuard)
  async createReturn(@Req() req: any, @Body() body: unknown) {
    const staff = req.staff as StaffPrincipal;
    const storeId = this.assertShopStore(staff);
    const input = parse(CreateReturnOrderSchema, body);
    return this.returnOrderService.create(
      input,
      { type: 'EMPLOYEE', id: staff.employeeId },
      { storeId },
    );
  }

  @Get('stocktakes')
  @UseGuards(StaffAuthGuard)
  async listStocktakes(@Req() req: any) {
    const staff = req.staff as StaffPrincipal;
    if (!staff.storeId) return { items: [], total: 0, page: 1, pageSize: 20, totalPages: 0 };
    return this.stocktakeService.listForStaff(staff.storeId);
  }

  @Post('stocktakes')
  @UseGuards(StaffAuthGuard)
  async createStocktake(@Req() req: any, @Body() body: unknown) {
    const staff = req.staff as StaffPrincipal;
    if (!staff.storeId) throw new BadRequestException('您尚未分配所属门店，请联系管理员');
    const input = parse(CreateStocktakeSchema, body);
    return this.stocktakeService.create(
      input,
      { type: 'EMPLOYEE', id: staff.employeeId },
      { locationId: staff.storeId },
    );
  }

  // ─── 我的业绩（今日）────────────────────────────────────────

  @Get('performance/today')
  @UseGuards(StaffAuthGuard)
  async todayPerformance(@Req() req: any) {
    const staff = req.staff as StaffPrincipal;
    const now = new Date();
    const cst = new Date(now.getTime() + 8 * 3600 * 1000);
    const ymd = cst.toISOString().slice(0, 10);
    const startDate = new Date(`${ymd}T00:00:00+08:00`).toISOString();
    const endDate = new Date(`${ymd}T23:59:59.999+08:00`).toISOString();
    return this.performanceService.summary({
      startDate,
      endDate,
      employeeId: staff.employeeId,
    });
  }
}
