# 服装线实施计划

> **状态**：🟡 M0 进行中 / M1 设计中（2026-12-14）
> **上游方案**：[assessment.md](assessment.md)（决策 D1–D13 以此为准）、[product-plan.md](product-plan.md)（产品逻辑）
> **代码基线**：从如故 `weSale@2c5d7bf` 分叉（D12），本仓 HEAD 保留上游历史。
> **进度台账**：[docs/ROADMAP.md](../ROADMAP.md)

本文只写「怎么落地、按什么顺序、做完怎么验」。M2–M5 等摸底（assessment.md §13）有答案后启动，本文不提前承诺。

## 1. 分期边界

| 期 | 本轮做不做 | 内容 | 完成判据 |
| --- | --- | --- | --- |
| M0 立线 | ✅ 做 | fork、换装、章程、仓库骨架、spike 清单与摸底问卷落档 | 基线 `pnpm type-check` 绿；方案/章程/台账可读 |
| M1 商品与库存地基 | ✅ 做 | SKU、库存余额与流水、期初导入、商城选色码、线上单扣减/回补 | assessment.md §10 M1 三条验收 |
| M2 采购闭环 | ⏳ 等摸底 | 识别、校对、验货、定价、价签、上架 | — |
| M3 调拨与门店销售 | ⏳ 等摸底 | 发货、收货、扫码开单、业绩 | — |
| M4 连接 | ⏳ 等摸底 | 支付即连接、顾问指向卖方、回访任务 | — |
| M5 复购经营 | ⏳ 等摸底 | 到货提醒、新品、换季、召回、看板 | — |

## 2. M0 立线

### 2.1 已完成

- [x] 从 `weSale@2c5d7bf` 稀疏 fork：保留 `apps/api|admin|miniapp|sidebar`、`infra`、`docs`、`scripts`、根配置；不带 `marketing/`（5.8G 未跟踪素材）、`apps/landing`、`.env*`、`screenshots/`、`.playwright-mcp/`。
- [x] 换装：包作用域 `@wesale` → `@myself`（225 个文件）；根包名 `myself`；数据库名 `myself`；`PROJECT_NAME` 默认 `myself`。
- [x] 移除 landing 线：`Dockerfile.landing`、compose 服务、CI 构建段、根 scripts。
- [x] 章程：`README.md`、`CLAUDE.md`、`AGENTS.md` 改写为服装线；五条铁律与复用边界写入 `CLAUDE.md`。
- [x] 基线验证：`pnpm install`、`pnpm sync`、`pnpm type-check` 全部通过。
- [x] 概念演示 `demo/` 与两份方案文档纳入项目根。

### 2.2 待办（要人参与）

- [ ] 摸底问卷（assessment.md §13 Q1–Q9）发给商家，答案回填表格。
- [ ] 六项 spike（assessment.md §11.1 S1–S6）：
  - S1 吊牌二维码跳小程序（微信后台配测试范围，真机扫）
  - S2 价签打印机选型（云打印 / 蓝牙各拿一台打样）
  - S3 企微内打开员工端免登（真机授权）
  - S4 「联系我」插件归因（如故遗留真机清单 V1–V7）
  - S5 采购单识别准确率（≥20 张真实单据）
  - S6 付款码支付准入（商户平台）
- [ ] 品牌名、仓库名、包作用域最终确认（当前 `MYSELF` / `@myself` 为占位）。
- [ ] 小程序 appId、微信支付商户号、企微 secret 等真实配置（现在仍是如故占位）。

### 2.3 仓库约定

- 零售新代码集中在 `apps/api/src/modules/retail/`，对如故基线只做可空列手术。
- 新增模型追加在 `schema.prisma` 末尾；迁移按 `YYYYMMDDHHMMSS_snake_case` 追加；初始化数据随迁移 INSERT。
- 上游如故文档（`docs/product/prd.md`、`docs/ROADMAP.md` 历史部分）保留作基线参考，冲突以 `docs/apparel/` 为准。

## 3. M1 设计

### 3.1 目标与验收

| 目标 | 验收（assessment.md §10） |
| --- | --- |
| SKU | 一个款下多个色码；吊牌码 `款号-色-码` 唯一 |
| 库存余额与流水 | 任取十个 SKU，余额等于实点；流水只追加、带来源单据与操作人 |
| 期初导入 | Excel/CSV 导入后抽盘一致 |
| 商城选色码 | 多规格商品必须选码才能加购；线上单支付后总仓减一 |
| 扣减/回补 | 下单即扣，超时关单/取消回补，库存不为负 |

### 3.2 数据模型（草案，待评审）

追加在 `schema.prisma` 末尾：

```prisma
enum StoreType {
  WAREHOUSE // 总仓
  SHOP      // 门店
}

enum ProductSkuStatus {
  ACTIVE
  INACTIVE
}

enum StockMovementType {
  PURCHASE_IN   // 采购入库
  TRANSFER_OUT  // 调拨发货
  TRANSFER_IN   // 门店收货
  SALE          // 开单占用
  SALE_RELEASE  // 未付关单/取消回补
  RETURN        // 退货入库
  ADJUST        // 盘点差异、期初建账
}

model ProductSku {
  id        String           @id @default(cuid())
  productId String           @map("product_id")
  skuCode   String           @unique @map("sku_code") // 吊牌码：款号-色-码
  color     String
  size      String
  barcode   String?          @unique // 供应商条码（Q4：不统一，可空）
  costFen   Int              @default(0) @map("cost_fen")
  priceFen  Int?             @map("price_fen") // 覆盖款价；null = 用 Product.priceFen
  status    ProductSkuStatus @default(ACTIVE)
  sort      Int              @default(0)
  createdAt DateTime         @default(now()) @map("created_at")
  updatedAt DateTime         @updatedAt @map("updated_at")
  deletedAt DateTime?        @map("deleted_at")

  product   Product         @relation(fields: [productId], references: [id])
  balances  StockBalance[]
  movements StockMovement[]
  orderItems OrderItem[]
  cartItems  CartItem[]

  @@unique([productId, color, size])
  @@index([productId])
  @@index([barcode])
  @@map("product_skus")
}

model StockBalance {
  id         String   @id @default(cuid())
  locationId String   @map("location_id") // Store.id（总仓或门店）
  skuId      String   @map("sku_id")
  quantity   Int      @default(0)
  createdAt  DateTime @default(now()) @map("created_at")
  updatedAt  DateTime @updatedAt @map("updated_at")

  location Store     @relation("StoreStockBalances", fields: [locationId], references: [id])
  sku      ProductSku @relation(fields: [skuId], references: [id])

  @@unique([locationId, skuId])
  @@index([skuId])
  @@map("stock_balances")
}

model StockMovement {
  id           String            @id @default(cuid())
  type         StockMovementType
  locationId   String            @map("location_id")
  skuId        String            @map("sku_id")
  quantity     Int               // 带方向：正加负减
  balanceAfter Int               @map("balance_after")
  sourceType   String            @map("source_type") // ORDER / TRANSFER / STOCKTAKE / IMPORT
  sourceId     String            @map("source_id")
  sourceNo     String?           @map("source_no")
  unitCostFen  Int?              @map("unit_cost_fen")
  operatorType String?           @map("operator_type") // ADMIN / EMPLOYEE / SYSTEM
  operatorId   String?           @map("operator_id")
  remark       String?
  createdAt    DateTime          @default(now()) @map("created_at")

  location Store      @relation("StoreStockMovements", fields: [locationId], references: [id])
  sku      ProductSku @relation(fields: [skuId], references: [id])

  @@index([skuId, createdAt])
  @@index([locationId, createdAt])
  @@index([sourceType, sourceId])
  @@map("stock_movements")
}
```

对现有模型的改动（全部可空或带默认值）：

| 模型 | 改动 |
| --- | --- |
| `Product` | `styleNo String? @map("style_no")`（款号，补货命中）、`season String?`、`costFen Int? @map("cost_fen")` |
| `Store` | `type StoreType @default(SHOP)`；迁移预置一条 `code='CENTRAL'` 的总仓 |
| `OrderItem` | `skuId String? @map("sku_id")` + 关系 + 索引（存量单无 SKU） |
| `CartItem` | `skuId String? @map("sku_id")`；唯一键 `userId+productId` → `userId+skuId`；迁移为存量商品生成默认 SKU 并回填 |

### 3.3 库存服务（`modules/retail/`）

一条写路径，两个原语：

```
applyMovement(tx, { locationId, skuId, delta, type, sourceType, sourceId, operator })
  ├─ delta < 0：条件扣减 updateMany(quantity >= -delta)，count=0 抛「库存不足」
  ├─ delta > 0：upsert 余额
  ├─ 回读余额 → 写 StockMovement（balanceAfter）
  └─ 全程在调用方的 $transaction 内
```

- 余额与流水同事务（铁律 3）。
- 不允许负库存（铁律 2）：扣减用条件更新，并发安全。
- 订单占用与回补成对：
  - `reserveOrderStock(tx, order)`：门店单扣 `order.storeId`，线上单扣总仓。
  - `releaseOrderStock(tx, order)`：按原流水回补，写 `SALE_RELEASE`。
  - 幂等键：`(sourceType='ORDER', sourceId=orderId, type)` 查重，防重复回补。
- 退款回补留到 M3（随退换货），M1 只做未付关单回补。

### 3.4 接线点

| # | 位置 | 改什么 | M1 |
| --- | --- | --- | --- |
| 1 | `order.service.ts` `resolveOrderLines` | 接受 `skuId`；有 SKU 的商品必须给 SKU；返回 sku 与价格 | ✅ |
| 2 | `createMiniappOrder` | 事务内 `reserveOrderStock`（总仓） | ✅ |
| 3 | `createStoreOrder` | 事务内 `reserveOrderStock`（门店） | ✅（为 M3 铺路，M1 即可用） |
| 4 | `createOrder`（KF） | 同上（线上单，总仓）；无 SKU 的存量商品走默认 SKU | ✅ |
| 5 | `cancelExpiredOrder` / `order-expiry.service.ts` | 事务内 `releaseOrderStock`；注释口径同步改 | ✅ |
| 6 | 店员取消订单（若有） | 回补 | 查无入口，补 REST 时接 |
| 7 | `cart.service.ts` | 按 `skuId` 加购/改量；多规格商品必须选码 | ✅ |
| 8 | `mall.service.ts` 下单 | `items[].skuId` 透传 | ✅ |
| 9 | `Product` 详情接口（REST + tRPC） | 返回 `skus[]`（公开字段） | ✅ |
| 10 | `admin-nav.ts` + `GRANT_GROUPS` + `seed.ts` | 零售菜单组：库存查询、期初导入、SKU 管理 | ✅ |
| 11 | 新增零售 REST 控制器 | 员工端/导入走 REST（uni-app 先例：`utils/http.ts`） | ✅ |

### 3.5 期初导入

- 入口：管理后台「库存 → 期初导入」，上传 CSV/Excel。
- 列：`款号, 品名, 颜色, 尺码, 吊牌码, 供应商条码, 成本(元), 零售价(元), 总仓数量`。
- 行为：按款号 upsert `Product`（款）+ `ProductSku`；写 `StockBalance`（总仓）+ `StockMovement(ADJUST, sourceType=IMPORT)`。
- 校验：吊牌码重复、颜色/尺码为空、数量为负 → 整批拒绝并返回行号。
- 实现顺序：先 CSV（无新依赖），Excel 用 `xlsx` 若仓库已有依赖；没有再评估。

### 3.6 商城选色码

- 商品详情返回 `skus[]`：`id/skuCode/color/size/priceFen/status/stock`（stock 为总仓可用数）。
- 小程序详情页：颜色、尺码两个选择器；未选齐时「加入购物车」禁用；售罄的码置灰。
- 购物车按 `skuId` 去重累加；下单 items 带 `skuId`。
- 存量单商品（无 SKU）：迁移生成默认 SKU（颜色「默认」、尺码「均码」、码 `款号-DEFAULT`），前端不显示选择器。

### 3.7 权限与菜单

| 权限串 | 用途 |
| --- | --- |
| `inventory:read` | 库存余额、流水查询 |
| `inventory:import` | 期初导入 |
| `inventory:adjust` | 盘点调整（M1 只留权限点，接口随盘点） |
| `sku:read/create/update/delete` | SKU 管理（挂在商品详情内） |

三处同步：`ADMIN_NAV`、`GRANT_GROUPS`、`seed.ts`；启动期 `AdminNavConsistencyService` 会校验。

### 3.8 迁移策略

1. 新表：`product_skus`、`stock_balances`、`stock_movements`。
2. 存量列：`products.style_no/season/cost_fen`、`stores.type`、`order_items.sku_id`、`cart_items.sku_id`。
3. 数据迁移：为每个存量 `Product` 生成默认 SKU；回填 `cart_items.sku_id`；`store` 预置总仓。
4. 唯一键切换：先建新唯一索引 `(user_id, sku_id)`，再删旧 `(user_id, product_id)`。
5. 全部用 `migrate dev` 本地验证；迁移文件入库。

### 3.9 验证计划

| 层 | 怎么验 |
| --- | --- |
| Schema | `prisma validate`、`prisma migrate dev` 本地库跑通 |
| 库存服务 | vitest：扣减并发（条件更新 count=0）、回补幂等、余额流水一致 |
| 订单 | vitest：miniapp 下单扣总仓、超时关单回补、库存不足拒绝 |
| 类型 | `pnpm type-check` |
| 商城 | 本地 H5：多规格商品不选码不能加购；选码后购物车/下单带 skuId |
| 期初导入 | 造 10 个 SKU 的 CSV，导入后查余额与流水 |

## 4. 风险与未决

| 项 | 说明 | 处理 |
| --- | --- | --- |
| `CartItem` 唯一键切换 | 破坏性约束变更 | 迁移生成默认 SKU + 回填；先本地验证 |
| 旁路建单 | `gift.service.ts`、`coupon.service.ts` 绕过 `OrderService` | M1 不接库存；礼品/兑换卡不属于服装 SKU，M1 后在确认页补选码（assessment.md §6.7） |
| KF 建单 | 客服链路建单也要扣库存 | M1 接默认 SKU + 库存；S5 识别准确率不影响 |
| 事件白名单 | 未登记事件被丢弃 | 交付完成/调拨到店/缺货登记在 M3/M4 登记，M1 不新增 |
| 如故存量数据 | demo 护肤商品会生成默认 SKU | 数据仅用于开发；期初导入会重建服装商品 |
| 真机与外部平台 | S1–S6 无法在本地完成 | M0 待办，等商家/真机 |

## 5. 本轮不做

- 员工端小程序（M2 起；M1 的零售 REST 控制器为它铺路）。
- 采购单、识别、验货、定价、价签、调拨（M2/M3）。
- 业绩报表、顾问指向卖方、回访任务（M3/M4）。
- 退换货、盘点、改价（M3 起；M1 只留 `ADJUST` 流水类型与权限点）。
- 到店自提、门店发货（D5 后置）。
- 多租户、加盟分账（范围外）。
