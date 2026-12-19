# 服装线实施计划

> **状态**：🟡 M0 技术部分完成 / ✅ M1 已落地（代码 + 本地真库验证，2026-12-14）
> **上游方案**：[assessment.md](assessment.md)（决策 D1–D13 以此为准）、[product-plan.md](product-plan.md)（产品逻辑）
> **代码基线**：从如故 `weSale@2c5d7bf` 分叉（D12），本仓 HEAD 保留上游历史。
> **进度台账**：[docs/ROADMAP.md](../ROADMAP.md)

本文只写「怎么落地、按什么顺序、做完怎么验」。M2–M5 等摸底（assessment.md §13）有答案后启动，本文不提前承诺。

## 1. 分期边界

| 期                | 本轮做不做 | 内容                                                       | 完成判据                                      |
| ----------------- | ---------- | ---------------------------------------------------------- | --------------------------------------------- |
| M0 立线           | ✅ 做      | fork、换装、章程、仓库骨架、spike 清单与摸底问卷落档       | 基线 `pnpm type-check` 绿；方案/章程/台账可读 |
| M1 商品与库存地基 | ✅ 做      | SKU、库存余额与流水、期初导入、商城选色码、线上单扣减/回补 | assessment.md §10 M1 三条验收                 |
| M2 采购闭环       | ⏳ 等摸底  | 识别、校对、验货、定价、价签、上架                         | —                                             |
| M3 调拨与门店销售 | ⏳ 等摸底  | 发货、收货、扫码开单、业绩                                 | —                                             |
| M4 连接           | ⏳ 等摸底  | 支付即连接、顾问指向卖方、回访任务                         | —                                             |
| M5 复购经营       | ⏳ 等摸底  | 到货提醒、新品、换季、召回、看板                           | —                                             |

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

| 目标           | 验收（assessment.md §10）                                  |
| -------------- | ---------------------------------------------------------- |
| SKU            | 一个款下多个色码；吊牌码 `款号-色-码` 唯一                 |
| 库存余额与流水 | 任取十个 SKU，余额等于实点；流水只追加、带来源单据与操作人 |
| 期初导入       | Excel/CSV 导入后抽盘一致                                   |
| 商城选色码     | 多规格商品必须选码才能加购；线上单支付后总仓减一           |
| 扣减/回补      | 下单即扣，超时关单/取消回补，库存不为负                    |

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

| 模型        | 改动                                                                                                          |
| ----------- | ------------------------------------------------------------------------------------------------------------- |
| `Product`   | `styleNo String? @map("style_no")`（款号，补货命中）、`season String?`、`costFen Int? @map("cost_fen")`       |
| `Store`     | `type StoreType @default(SHOP)`；迁移预置一条 `code='CENTRAL'` 的总仓                                         |
| `OrderItem` | `skuId String? @map("sku_id")` + 关系 + 索引（存量单无 SKU）                                                  |
| `CartItem`  | `skuId String? @map("sku_id")`；唯一键 `userId+productId` → `userId+skuId`；迁移为存量商品生成默认 SKU 并回填 |

### 3.3 库存服务（`modules/retail/`）

**M1 落地约束（三份设计评审后定型）**

1. **M1 只给小程序单接库存**：`createMiniappOrder` 下单扣总仓，`cancelExpiredOrder` 关单回补。
   - `createStoreOrder`（POS）**不接**：M1 没有任何把库存铺到门店的路径（调拨在 M3），接了只会账实不符。推迟 M3，随调拨/门店入库一起上。
   - `createOrder`（KF）**不接**：客服链路没有选码能力，M1 不扣库存；商品若已有真实 SKU 且未给 `skuId`，直接拒绝建单（不能静默落到占位 SKU 错扣）。
2. **一条写路径** `applyMovement(tx, …)`，余额与流水同事务：
   - 用 `UPDATE … SET quantity = quantity + $delta WHERE … AND quantity + $delta >= 0 RETURNING quantity`（加库存用 `INSERT … ON CONFLICT DO UPDATE … RETURNING quantity`）一次拿到 `balanceAfter`，不做事后回读。
   - 幂等键行级化：`(sourceType, sourceId, type, skuId)` 唯一索引；写入前在同一事务内 `pg_advisory_xact_lock(hashtext(key))` 串行化同键，再查重 → 已存在直接返回。
   - 多明细按 `skuId` 全局排序后逐行加锁，避免死锁；捕获 `40P01` 由调用方整单重试（M1 先排序，不加重试框架）。
   - 负库存由 SQL 条件更新兜底，`UPDATE` 返回 0 行 → 抛「库存不足」。
3. **订单占用与回补成对**：
   - `reserveOrderStock(tx, orderId, lines, locationId)`：逐行 `applyMovement(-qty, SALE, ORDER, orderId)`。
   - `releaseOrderStock(tx, order)`：先查该单每个 `skuId` 的 `SALE` 流水；**只对真实扣过库存的行回补**，库位取自原 `SALE` 流水的 `locationId`（不重新推断），写 `SALE_RELEASE`；无 `SALE` 流水（存量单/KF 单/门店单）跳过。
   - 重复关单只回补一次：关单 CAS `count>0` 才回补，回补本身也有唯一键兜底。
4. **退款回补（小改动，M1 包含）**：`handleRefundCallback` 内对已扣库存的订单行写 `RETURN` 回补，库位同样取自原 `SALE` 流水，幂等键 `(ORDER, orderId, RETURN, skuId)`；兑换卡/积分单无 `OrderItem`，自然跳过。
5. **占位 SKU 铁律**：`isPlaceholder=true` 的 SKU 不可选、不公开、不参与下单扣减。它只为存量商品的 `CartItem` 外键与「一商品至少一 SKU」不变量存在。存量非服装商品继续按商品级下单，库存不跟踪。
6. **总仓唯一**：`Store.type=WAREHOUSE` 加部分唯一索引（`WHERE type='WAREHOUSE' AND deleted_at IS NULL`）；服务端按 `type` 查总仓，不只依赖 `code='CENTRAL'`。

### 3.4 接线点

| #   | 位置                                        | 改什么                                                                                                                           | M1   |
| --- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | `order.service.ts` `resolveOrderLines`      | 接受 `skuId`；校验 SKU 归属/ACTIVE/未删/非占位；价格用 `sku.priceFen ?? product.priceFen`；多规格商品缺 `skuId` 时按路径策略拒绝 | ✅   |
| 2   | `createMiniappOrder`                        | 事务内 `reserveOrderStock`（总仓）；`skuPolicy='required'`                                                                       | ✅   |
| 3   | `createStoreOrder`                          | 不接库存；`skuPolicy='optional'`（有真实 SKU 且无 skuId → 拒绝，避免错单）                                                       | 不接 |
| 4   | `createOrder`（KF）                         | 不接库存；同上策略，不静默用占位 SKU                                                                                             | 不接 |
| 5   | `cancelExpiredOrder`                        | 事务内 CAS 关单成功后 `releaseOrderStock`                                                                                        | ✅   |
| 6   | `handleRefundCallback`                      | REFUNDED 落地时按原 SALE 流水回补                                                                                                | ✅   |
| 7   | `markPaidByOrderNo`                         | 状态推进改 CAS（`updateMany where status=PENDING`），消除与关单的覆盖竞态                                                        | ✅   |
| 8   | `cart.service.ts`                           | 唯一键切 `(userId, skuId)`；校验 SKU 归属/可售；无真实 SKU 的存量商品用占位 SKU 挂车（前端不显示规格）                           | ✅   |
| 9   | `mall.service.ts` 下单                      | `items[].skuId` 透传（shared schema 已加）                                                                                       | ✅   |
| 10  | `Product` 详情接口（REST + tRPC）           | 显式字段白名单返回 `skus[]`；**绝不返回 `costFen`**；只给 `available` 布尔，不给精确库存数                                       | ✅   |
| 11  | `admin-nav.ts` + `GRANT_GROUPS` + `seed.ts` | 零售菜单：库存查询、期初导入（仅 `inventory:read/import`）                                                                       | ✅   |
| 12  | 新增零售 REST 控制器                        | 期初导入走 REST；`JwtAuthGuard` + 显式校验 `user.type==='admin'` 与 `inventory:import`                                           | ✅   |

### 3.5 期初导入

- 入口：管理后台「库存 → 期初导入」，上传 CSV/Excel（`exceljs` 仓库已有）。
- 列：`款号, 品名, 颜色, 尺码, 吊牌码, 供应商条码, 成本(分), 零售价(分), 总仓数量`。
- 行为：按款号 upsert `Product`（款）+ `ProductSku`（按 `skuCode`）；写 `StockBalance`（总仓）+ `StockMovement(ADJUST, sourceType=IMPORT)`。
- **批次幂等**：`batchId = sha256(文件内容)` 作为 `sourceId`；同一文件重复上传不重复入库。
- 语义：**增量入库**（每行 `delta=quantity`），不覆盖既有余额；期初导入只用于首次铺货，M2 起走采购入库。
- 校验：吊牌码/款色码重复、颜色/尺码为空、数量为负、同一款号品名不一致 → 整批拒绝并返回行号；全部行通过才写库。
- 操作人：`operatorType='ADMIN'`、`operatorId=当前管理员`。

### 3.6 商城选色码

- 商品详情返回 `skus[]`：`id/skuCode/color/size/priceFen/available`（`available` 仅表示总仓是否有货）。
- 公开条件：`Product.status=ACTIVE && !deletedAt && sku.status=ACTIVE && !sku.deletedAt && !sku.isPlaceholder`。
- 小程序详情页：颜色、尺码两个选择器；未选齐时「加入购物车」「立即购买」禁用；售罄置灰；价格随选中 SKU 切换。
- 购物车按 `skuId` 去重累加；下单 items 带 `skuId`。
- 存量商品（只有占位 SKU）：接口返回空 `skus[]`，前端不显示选择器，沿用商品级加购/下单。

### 3.7 权限与菜单

| 权限串             | 用途               |
| ------------------ | ------------------ |
| `inventory:read`   | 库存余额、流水查询 |
| `inventory:import` | 期初导入           |

- 不设 `sku:read/create/update/delete`（M2 随商品/SKU 管理一起上），避免孤立 read 权限触发一致性校验。
- 不设 `inventory:adjust`（盘点在 M3）。
- 三处同步：`ADMIN_NAV`、`GRANT_GROUPS`、`seed.ts`；启动期 `AdminNavConsistencyService` 校验。

### 3.8 迁移策略

1. 迁移一（已生成）：新表 `product_skus`/`stock_balances`/`stock_movements`；`products.style_no/season/cost_fen`、`stores.type`、`order_items/cart_items.sku_id`；存量商品占位 SKU、购物车回填、总仓预置、唯一键切换。
2. 迁移二：`OrderItem` 加 SKU 快照列（`sku_code_snapshot/sku_color_snapshot/sku_size_snapshot`，可空）；`stores` 加 `type='WAREHOUSE'` 部分唯一索引。
3. 迁移在业务流量下执行时，`cart_items` 收紧约束会短暂阻塞旧代码加购；上线窗口需停旧 API 或低峰执行，迁移文件内注明。
4. 每次迁移后用 `migrate diff` 校验 schema 与迁移状态一致（应为空）。

### 3.9 验证计划

| 层       | 怎么验                                                                                                              |
| -------- | ------------------------------------------------------------------------------------------------------------------- |
| Schema   | `prisma validate`、`migrate diff` 为空、迁移在本地库重放通过                                                        |
| 库存服务 | vitest：并发扣减不超卖、余额与流水一致、幂等重复调用只记一条、负库存拒绝、多行按 skuId 排序                         |
| 订单     | vitest：miniapp 下单扣总仓、支付不重复扣、超时关单回补一次、双关单并发只回补一次、库存不足拒绝、多规格缺 skuId 拒绝 |
| 公开接口 | 断言详情响应不含 `costFen/cost_fen`，占位 SKU 不出现，售罄 `available=false`                                        |
| 权限     | `admin-nav.spec` 通过；seed 后 `inventory:read/import` 存在且导航三处一致                                           |
| 类型     | `pnpm type-check`                                                                                                   |
| 商城     | 本地 H5：多规格商品不选码不能加购；选码后购物车/下单带 skuId；售罄置灰                                              |
| 期初导入 | 10 行 CSV 导入后余额/流水正确；同一文件二次上传不重复入库；错误行整批拒绝并给行号                                   |

### 3.10 M1 落地记录（2026-12-14）

**交付**

- 数据：`ProductSku`、`StockBalance`、`StockMovement`；`Product.styleNo/season/costFen`、`Store.type`、`OrderItem.skuId + 三个快照列`、`CartItem.skuId`；三个迁移已追加并在本地 `migrate deploy` 通过。
- 服务：`apps/api/src/modules/retail/`（StockService 单写路径、StockImportService、inventory tRPC/REST）。
- 接线：小程序下单扣总仓、超时关单回补、退款回补；KF/门店单不扣库存；购物车/兑换卡对真实 SKU 商品强制选码。
- 管理端：库存余额/流水两页 + 期初导入（CSV/XLSX，批次幂等、整批校验）；商品表单增加款号/季节/款级成本。
- 小程序：详情页选色选码、售罄置灰、购物车/确认页透传 skuId、订单展示规格。

**本地验证结果**

- `pnpm type-check` 通过；API 1291 tests 全绿（含 3 个真实 PostgreSQL 集成文件）。
- 并发：同一 SKU 初始 5 件、10 个事务各扣 1 → 5 成功 5 拒绝，余额 0，SALE 流水 5 条。
- 幂等：并发 3 次同来源同类型写入 → 只落 1 条流水、只加一次库存；重复关单/重复退款回调不叠加回补。
- 订单：下单扣减 + SKU 快照；库存不足整单回滚（订单不落库）；关单回补；支付后退款写 RETURN。
- 导入：10 行 CSV 建 3 款 10 SKU、余额合计 55；同一文件二次上传 `movementCount=0`；错误行整批拒绝；增量文件只加库存不重复建款。
- 权限：seed 后 `inventory:read/import` 存在；管理员/超管可导入，访客只读；`admin-nav.spec` 通过。
- 浏览器走查（2026-12-19，隔离库 + 本地 H5/管理端）：
  - 商城详情页多规格未选色码时「加入购物车」「立即购买」禁用；选色后按颜色显示尺码，售罄尺码置灰且不可选；选中 SKU 后价格切换为 `sku.priceFen`（¥1399 覆盖款价 ¥1299）。
  - 加购/购物车/确认页带 `skuId`；同 SKU 重复加购累加数量；确认页显示规格与 SKU 价；提交订单落 `OrderItem.skuId` + 三个 SKU 快照列，总仓 `SALE` 流水扣减、余额归零后详情页该规格自动置灰。
  - 存量商品（无真实 SKU）详情返回空 `skus[]`、不显示选择器，加购落到占位 SKU 且购物车返回 `sku: null`。
  - 公开详情响应无 `costFen/cost_fen`；管理端库存余额/流水两页与期初导入弹窗可用，同一文件二次上传 `movementCount=0`；`prisma migrate diff` 无差异；3 个真实 PostgreSQL 集成文件 11 tests 通过。

**未覆盖 / 后续**

- 门店单库存接线、调拨、盘点、改价按计划留到 M3。

## 4. 风险与未决

| 项                    | 说明                                                       | 处理                                                                              |
| --------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `CartItem` 唯一键切换 | 破坏性约束变更                                             | 迁移生成默认 SKU + 回填；先本地验证                                               |
| 旁路建单              | `gift.service.ts`、`coupon.service.ts` 绕过 `OrderService` | M1 不接库存；礼品/兑换卡不属于服装 SKU，M1 后在确认页补选码（assessment.md §6.7） |
| KF 建单               | 客服链路没有选码能力                                       | M1 不扣库存；真实 SKU 商品缺 `skuId` 时显式拒绝建单，绝不静默用占位 SKU 扣减      |
| 门店单                | M1 没有门店入库来源                                        | 库存接线推迟 M3；M1 POS 仍可卖存量商品，真实 SKU 商品需等员工端扫码开单           |
| 事件白名单            | 未登记事件被丢弃                                           | 交付完成/调拨到店/缺货登记在 M3/M4 登记，M1 不新增                                |
| 如故存量数据          | demo 护肤商品会生成默认 SKU                                | 数据仅用于开发；期初导入会重建服装商品                                            |
| 真机与外部平台        | S1–S6 无法在本地完成                                       | M0 待办，等商家/真机                                                              |

## 5. 本轮不做

- 员工端小程序（M2 起；M1 的零售 REST 控制器为它铺路）。
- 采购单、识别、验货、定价、价签、调拨（M2/M3）。
- 业绩报表、顾问指向卖方、回访任务（M3/M4）。
- 退换货、盘点、改价（M3 起；M1 只留 `ADJUST` 流水类型与权限点）。
- 到店自提、门店发货（D5 后置）。
- 多租户、加盟分账（范围外）。
