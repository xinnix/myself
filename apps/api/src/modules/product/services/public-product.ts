import { PrismaService } from '../../../prisma/prisma.service';
import { StockService } from '../../retail/services/stock.service';

/**
 * 公开商品详情的字段白名单（REST 与 tRPC 共用）。
 * 绝不能返回 costFen / cost_fen、创建人等后台字段。
 * SKU 只暴露可选规格与「总仓是否有货」布尔，不暴露精确库存。
 */
export const PUBLIC_PRODUCT_SELECT = {
  id: true,
  name: true,
  slug: true,
  description: true,
  shortDescription: true,
  coverImage: true,
  images: true,
  category: true,
  season: true,
  priceFen: true,
  originalPriceFen: true,
  billingCycle: true,
  features: true,
  trialDays: true,
} as const;

/** 公开可见 SKU：上架、未删、非占位；售罄也返回（前端置灰） */
const PUBLIC_SKU_WHERE = {
  status: 'ACTIVE',
  deletedAt: null,
  isPlaceholder: false,
} as const;

export async function findPublicProductBySlug(
  prisma: PrismaService,
  stockService: StockService,
  slug: string,
) {
  const product = await prisma.product.findFirst({
    where: { slug, deletedAt: null, status: 'ACTIVE' },
    select: {
      ...PUBLIC_PRODUCT_SELECT,
      skus: {
        where: PUBLIC_SKU_WHERE,
        orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }],
        select: { id: true, skuCode: true, color: true, size: true, priceFen: true },
      },
    },
  });
  if (!product) return null;

  const availability = await stockService.getAvailabilityMap(product.skus.map((s) => s.id));
  return {
    ...product,
    skus: product.skus.map((sku) => ({
      id: sku.id,
      skuCode: sku.skuCode,
      color: sku.color,
      size: sku.size,
      // 有效价：SKU 覆盖价优先，否则回落到款价
      priceFen: sku.priceFen ?? product.priceFen,
      available: availability.get(sku.id) ?? false,
    })),
  };
}
