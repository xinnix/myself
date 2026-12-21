# 服装线实施计划

> **状态**：🟡 M0 技术部分完成 / ✅ M1 已落地（代码 + 本地真库验证，2026-12-14）/ 🟡 M2 主干已落地（2026-12-19；S2 打印机、S5 真实单据、S1 小程序真机待外部条件）/ ✅ M3 主干与后续已落地（2026-12-20；小程序 AppID、微信支付商户号、独立员工端 appId 待外部条件；退换货/盘点/改价口径待主人确认）/ 🟡 M4 不依赖微信配置部分已落地（2026-12-20；真实微信支付/小程序 AppID/企微 CorpID-Secret/员工端独立 appId 待外部条件）/ 🟡 M5 不依赖外部配置部分已落地（2026-12-20；含沉默召回服务端定时调度；真实消息发送通道、企微好友/加微数据待外部条件）
> **上游方案**：[assessment.md](assessment.md)（决策 D1–D13 以此为准）、[product-plan.md](product-plan.md)（产品逻辑）
> **代码基线**：从如故 `weSale@2c5d7bf` 分叉（D12），本仓 HEAD 保留上游历史。
> **进度台账**：[docs/ROADMAP.md](../ROADMAP.md)

本文只写「怎么落地、按什么顺序、做完怎么验」。摸底 §13 Q1–Q9 已于 2026-12-19 答复（见 assessment.md §13），M2/M3（含退换货/盘点/改价）主干、M4 与 M5 中不依赖外部配置部分已落地。

## 1. 分期边界

| 期                | 本轮做不做 | 内容                                                       | 完成判据                                      |
| ----------------- | ---------- | ---------------------------------------------------------- | --------------------------------------------- |
| M0 立线           | ✅ 做      | fork、换装、章程、仓库骨架、spike 清单与摸底问卷落档       | 基线 `pnpm type-check` 绿；方案/章程/台账可读 |
| M1 商品与库存地基 | ✅ 做      | SKU、库存余额与流水、期初导入、商城选色码、线上单扣减/回补 | assessment.md §10 M1 三条验收                 |
| M2 采购闭环       | 🟡 主干已落地 | 采购单/分批入库/建款、待定价与上架、价签预览与打印记录、识别管线 | assessment.md §10 M2；S2/S5/S1 真机与真实素材待补 |
| M3 调拨与门店销售 | ✅ 主干与后续已落地 | 调拨发货/收货（含差异）、门店扫码开单与线下收款、员工端 D2 绑定、业绩报表；退换货、盘点（ADJUST）、改价（权限+审计） | assessment.md §10 M3；真实微信/支付与员工端独立 appId 待补；退换货/盘点/改价口径待主人确认 |
| M4 连接           | 🟡 不依赖微信配置部分已落地 | 支付即连接（自有数据：顾问指向卖方 + 小程序结果页顾问卡）、试穿反馈、交付回访任务（员工端待办 + 管理端只读） | assessment.md §10 M4 中可离线验证部分；真实微信支付/小程序 AppID/企微配置待补 |
| M5 复购经营       | 🟡 不依赖外部配置部分已落地 | 缺货登记与到货通知任务、新品/换季/召回任务草稿、换季草稿与沉默召回服务端定时调度（每日 06:30/06:00 Asia/Shanghai，只建员工确认草稿）、复购经营看板（自有数据指标） | assessment.md §10 M5 中自有数据可验证部分；真实发送通道/企微加微数据待补 |

## 2. M0 立线

### 2.1 已完成

- [x] 从 `weSale@2c5d7bf` 稀疏 fork：保留 `apps/api|admin|miniapp|sidebar`、`infra`、`docs`、`scripts`、根配置；不带 `marketing/`（5.8G 未跟踪素材）、`apps/landing`、`.env*`、`screenshots/`、`.playwright-mcp/`。
- [x] 换装：包作用域 `@wesale` → `@myself`（225 个文件）；根包名 `myself`；数据库名 `myself`；`PROJECT_NAME` 默认 `myself`。
- [x] 移除 landing 线：`Dockerfile.landing`、compose 服务、CI 构建段、根 scripts。
- [x] 章程：`README.md`、`CLAUDE.md`、`AGENTS.md` 改写为服装线；五条铁律与复用边界写入 `CLAUDE.md`。
- [x] 基线验证：`pnpm install`、`pnpm sync`、`pnpm type-check` 全部通过。
- [x] 概念演示 `demo/` 与两份方案文档纳入项目根。

### 2.2 待办（要人参与）

- [x] 摸底问卷（assessment.md §13 Q1–Q9）发给商家，答案回填表格（2026-12-19，全部与默认假设一致）。
- [ ] 六项 spike（assessment.md §11.1 S1–S6）：
  - S1 吊牌二维码跳小程序（微信后台配测试范围，真机扫）— **阻塞**：Q8 尚无小程序 appId，待主人注册
  - S2 价签打印机选型（云打印 / 蓝牙各拿一台打样）— **阻塞**：待主人提供品牌型号与连接方式
  - S3 企微内打开员工端免登（真机授权）— Q7 未用企微，暂缓；D2 走兜底（邀请码 + 员工微信绑定）
  - S4 「联系我」插件归因（如故遗留真机清单 V1–V7）— Q7 未用企微，暂缓
  - S5 采购单识别准确率（≥20 张真实单据）— **阻塞**：待主人提供 ≥20 张真实采购单照片/纸质单及常用倍率
  - S6 付款码支付准入（商户平台）— **阻塞**：Q8 尚无微信支付商户号，待主人申请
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

## 4. M2 采购闭环

### 4.1 落地范围（2026-12-19，主干）

| 环节     | 实现                                                                                                                                                                                                                                     |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 单据与入库 | `PurchaseOrder`（DRAFT/SUBMITTED/PARTIAL/RECEIVED/CLOSED/CANCELLED）→ `PurchaseOrderLine`（款×色，含照片/识别原文/规则 flags）→ `PurchaseOrderItem`（款×色×码，应到/实收/瑕疵/成本）；分批入库用 `PurchaseReceipt` + `PurchaseReceiptItem`，库存流水 `sourceId=receipt.id`，瑕疵只登记不入库，多收按实收全额入库并标 `isOverage` |
| 提交建款 | 提交时按 `styleNo` 复用已有款（补货）或建 `DRAFT` Product（`priceFen=0`），按 `款×色×码` 生成/复用 SKU，`skuCode=款号-色-码`；提交事务内校验款色/同款尺码唯一与必填 |
| 识别     | `PurchaseRecognitionService` 调 `LlmClientService.chatJsonVision` 识别采购单图片；紧凑单行 JSON prompt，解析失败一次自修复重试；规则 flags（MISSING_STYLE_NO / MISSING_PRICE / ZERO_QTY / LINE_AMOUNT_MISMATCH / EXISTING_STYLE / DUPLICATE_COLOR / TOTAL_MISMATCH）；LLM 未配置时明确提示并允许手工录入 |
| 定价上架 | `Product.pricedAt` 标记定价时间；待定价 = DRAFT + 未定价 + 有采购来源 SKU；建议价 = round(成本×倍率)；支持批量定价、单款改价、SKU 覆盖价（`ProductSku.priceFen`）；上架 DRAFT→ACTIVE 要求已定价且有 SKU |
| 价签     | `PrintJob` 记录每次打印/重打；预览返回款名/款号/颜色尺码/有效价/条码值（`skuCode`）/QR URL（`${SERVER_URL}/api/retail/sku/:skuCode`）/总仓在库数（默认张数）；公共 `GET /api/retail/sku/:skuCode` 只返回已上架且无成本的唯一 SKU；管理端用 jsbarcode（Code128）+ antd QRCode 渲染 |
| 权限菜单 | 新增 `purchase:read/create/update`、`pricing:read/update`、`label:read/create`，同步 `ADMIN_NAV`、`GRANT_GROUPS`、`seed.ts`，迁移 SQL 内 INSERT 权限 |

### 4.2 M2 落地记录与验证

- 迁移 `202612190000000_add_m2_purchase_flow` 在隔离库全量 `migrate deploy` 通过，`migrate diff` 输出空差异；`prisma db seed` 通过。
- `pnpm type-check`、`pnpm lint`、`pnpm format:check` 通过；`pnpm test` 全量通过（含新增识别规则/采购入库单测与真实 PostgreSQL 集成测试）。
- 集成测试（`purchase.integration.spec.ts`）：建草稿 → 提交建款 → 两次入库（PARTIAL → RECEIVED，流水/余额一致）→ 批量定价 → 上架 → 价签预览/打印记录/重打/扫码定位 → 补货复用原款与原 SKU 且不改 ACTIVE 状态；测试临时数据自行清理。
- 浏览器走查（2026-12-19，隔离库 + 本地管理端）：
  - 新建页手工录入 2 个款（AW26-001/BLK M=3,L=2 ¥120；AW26-002/NVY S=1 ¥80）并「保存并提交」→ 详情页状态「待收货」，自动生成 SKU 与吊牌码。
  - 第一次只收 M=1 → 状态「部分入库」，欠 2；第二次收余量 → 状态「已入库」、入库记录 2 条（`PR…E14D50`、`PR…DA24C5`）；总仓余额 M=3/L=2/S=1，`PURCHASE_IN` 流水 4 条、`sourceType=PURCHASE`、带入库单号。
  - `/pricing` 批量定价（默认倍率 3）得 ¥360/¥240，逐个上架后「已上架」列出 2 款；`GET /api/retail/sku/AW26-001-BLK-M` 返回 `priceFen=36000, available=true`，未知码 404。
  - `/labels?orderId=…` 加载 3 个 SKU / 共 6 张（默认张数=总仓在库数），Code128 条码 SVG 与二维码正常渲染；「记录打印」成功（3 条 `PrintJob`，共 6 张）。
- 浏览器截图：`screenshots/m2-labels.png`（已 gitignore）。

### 4.3 外部依赖 / 待主人提供

- **S2 价签打印机**：需主人选型并各拿一台打样（云打印 / 蓝牙），提供品牌型号、连接方式与纸张规格；当前管理端只做预览、打印记录与浏览器打印。
- **S5 真实单据识别**：当前识别链路与规则已通，但真实准确率未验；需主人提供 ≥20 张真实采购单照片或纸质单，以及常用定价倍率。
- **S1 小程序真机扫码 / S6 微信支付**：Q8 尚无小程序 appId 与微信支付商户号，扫码跳转与真实支付待申请后真机验证。
- **员工端登录兜底**：Q7 未用企微，D2 走邀请码 + 员工微信绑定；M3 员工端按此实现，S3/S4 暂缓。

### 4.4 M3 落地记录与验证（2026-12-19，主干）

**范围（M3 主干）**：
- **调拨发货/收货**：`StockTransfer` / `StockTransferItem`。总仓员工按吊牌码拣货（或管理端一键拣齐）→ 发货 CAS 状态并写 `TRANSFER_OUT` 扣总仓、门店不变（在途）→ 门店确认收货写 `TRANSFER_IN` 加门店；实收 ≤ 实发，差异 > 0 必填差异原因并挂总部；支持取消（仅未发货）与结案（已收货）。
- **门店扫码开单与线下收款**：员工端按吊牌码解析 SKU 开单，`createStoreOrder` 同一事务扣本店库存（库存不足整单回滚），`salesEmployeeId` 由登录态注入（只认扫码开单人）；Q5 线下收款登记 `CASH`/`ALIPAY`（CAS PENDING→PAID，幂等重入），交付 PAID→COMPLETED，取消 PENDING→CANCELLED 并按原 SALE 流水回补本店库存（幂等）。
- **员工端身份（D2 兜底）**：管理员在 `/staff-access` 维护员工所属门店并生成一次性邀请码（默认 24h）；员工在 `/staff/login` 用邀请码 + 本人微信绑定后登录；员工 JWT `{sub, type:'employee'}` 走独立 `StaffAuthGuard`（不复用 admin/user JWT）；数据范围按所属门店裁剪。
- **业绩报表**：直接聚合 `orders`（`PAID`/`COMPLETED` 且 `salesEmployeeId` 非空），按 Asia/Shanghai 自然日 × 员工 × 门店分组；管理端 `/performance` 支持日期/门店/员工筛选，员工端「今日业绩」看本人。
- **前端**：管理端新增 `/transfers`（新建/拣货/发货/收货含差异/取消/结案）、`/performance`、`/staff-access`；员工端移动 H5 路由 `/staff/login`、`/staff`（扫码开单、本店订单与线下收款/交付/取消/领取码、调拨拣货/收货、今日业绩），暂放 admin 应用独立路由，不另起 uni-app 工程。
- **迁移与权限**：`202612190001000_add_m3_transfer_and_store_sales`（`prisma migrate diff` 生成 + 权限 INSERT：`transfer:read/create/update`、`performance:read`、`staff:read/manage`）；`admin-nav.ts`、`seed.ts`、迁移 SQL 三处同步。新增模型追加在 schema 末尾，`Order` 新增可空列 `sales_employee_id`、`offline_payment_method`、`offline_received_amount_fen`。

**验证**：
- 迁移在本地库 `migrate deploy` 通过，`prisma migrate diff --from-config-datasource --to-schema` 输出 `No difference detected`。
- `pnpm type-check`、`pnpm lint`、`pnpm format:check` 通过；`pnpm test` 全量通过（shared 101 + api 1324，含新增 `transfer-store-sales.integration.spec.ts` 11 例真实 PostgreSQL 集成测试与 `staff.service.spec.ts` 5 例单测）。
- 集成测试覆盖：未拣齐不能发货；发货扣总仓门店不变；并发重复收货只入账一次；差异必填原因且差异件不回补；库存不足整单回滚；取消不产生流水；门店开单扣本店库存并归属员工；库存不足不回滚订单；线下收款 CAS 与幂等；交付；取消回补且只回补一次；业绩只统计 PAID/COMPLETED 且有销售员工的订单。
- 浏览器走查（2026-12-19，本地 API + 管理端 + 真实库）：
  - 管理端 `/transfers` 新建调拨单（总仓→M3走查门店，2 个 SKU 共 3 件）→ 一键拣齐 → 发货 → 状态「已发货（在途）」→ 确认收货 → 状态「已收货」。
  - 管理端 `/staff-access` 生成邀请码 → 员工端 `/staff/login` 用邀请码 + devOpenid 完成绑定并进入 `/staff`（devOpenid 仅非生产回退）。
  - 员工端扫码 `WALKM3001` 加购开单 → 本店订单显示待支付且开单员工为当前员工 → 现金收款 → 已支付 → 确认交付 → 已交付；「今日业绩」显示 1 单 / 1 件 / ¥299.00；管理端 `/performance` 同日同员工同门店汇总一致。
  - 员工端「门店收货」对管理端新发的调拨单确认收货，状态变为「已收货」。
- 浏览器截图：`screenshots/m3-staff-transfers.png`（已 gitignore）。

**M3 后续**：退换货、盘点（`ADJUST` 流程与权限）、改价已于 2026-12-20 落地，见 §4.4.1；真实小程序码领取/微信支付（依赖小程序 appId 与微信支付商户号）；独立员工端小程序工程与真机微信授权（D2 兜底已先满足身份与门店范围，真实微信绑定在配置 `WX_APP_ID`/`WX_APP_SECRET` 后由后端走 code2Session，前端需在小程序容器取 code）。

**外部依赖 / 待主人提供**：
- 小程序 AppID / Secret（平台参数 `WX_APP_ID` / `WX_APP_SECRET`）：配置后员工端真实微信绑定与 `claim-qr` 小程序码可用；未配置时生产环境拒绝 devOpenid 回退。
- 微信支付商户号（`WX_MCH_ID` 等）：配置后门店单可走顾客扫码支付；当前线下收款登记为 Q5 兜底。
- 员工端独立小程序 appId（如与顾客端分开）：当前员工端以 admin 的移动 H5 路由交付并已走通全链路，后续可独立成 uni-app 小程序包复用同一批 REST。
- 退换货 / 盘点 / 改价规则：已按保守口径落地（见 §4.4.1），具体口径待主人确认。

### 4.4.1 M3 后续落地记录与验证（2026-12-20，退换货 / 盘点 / 改价）

**范围与采用口径（均取保守默认，待主人确认）**：
- **退换货**：新增 `ReturnOrder` / `ReturnOrderItem`（`ReturnOrderType RETURN|EXCHANGE`、`ReturnRefundMethod ORIGINAL|CASH|ALIPAY`）。仅门店订单（`source=STORE`、状态 `PAID/COMPLETED`）支持门店退换货，线上单沿用既有退款链路。退货不改写原订单状态与金额（原单仅累加 `refundedAt/refundAmountFen/refundReason`，退货单是退款事实源）；退款金额按原订单明细成交价快照 × 退回数量由系统计算，不接受手工作价；库存按原 `SALE` 流水库位写 `RETURN` 反向流水（`sourceType=RETURN`、`sourceId=returnOrder.id`），库存上限与幂等由同一事务 + 订单级 advisory lock + 已退数量聚合 + `StockMovement` 唯一键兜底，超退/并发超退被拒绝。换货 = 一张 `EXCHANGE` 退货单 + 同事务一张新 `PENDING` 门店销售单（按系统价、正常占用库存、归属操作员工），换入库存不足整单回滚。业绩冲销：`ReturnOrder.salesEmployeeId` 快照原单销售员工，业绩报表按退货单日期（Asia/Shanghai）扣减原销售员工的件数与金额，订单数不扣。
- **盘点**：新增 `Stocktake` / `StocktakeItem`。「盘点单 = 一批调整流水」：建单即过账（`COMPLETED`），同一事务内锁定余额行读取系统数，按「实点 - 系统」计算差异，仅差异非 0 时写 `ADJUST` 流水（`sourceType=STOCKTAKE`、`sourceId=stocktake.id`），记录系统数/实点数/差异/原因/操作人；实点数不能为负、同一单 SKU 不可重复；零差异不写流水。权限：查看挂 `inventory:read`，新建挂 `inventory:adjust`；员工端盘点自动锁定本人所属门店。
- **改价**：新增 `PriceChange` 审计表（批号、范围 PRODUCT/SKU、款/SKU、原价、新价、原因、操作人、时间）。管理端批量改价权限 `pricing:change`、改价记录查看 `pricing:read`；改价立即生效，历史订单仍按下单价格快照；支持款级价（PRODUCT）与 SKU 覆盖价（SKU）两种范围，原因必填、重复目标/归档商品/占位 SKU 拒绝。既有单款定价 `setProductPrice` 与 SKU 调价 `setSkuPrice` 也在同一事务写入 `PriceChange`（`reason` 可选，默认「单款改价」/「SKU 调价」/「恢复款价」）。**店员端无任何改价接口与入口**（铁律 1）。
- **模型与迁移**：新模型追加在 `schema.prisma` 末尾；`StockSourceType` 增加 `RETURN`；迁移 `20261221100000_add_m3_returns_stocktake_pricing`（`prisma migrate diff` 生成 + 权限 INSERT：`inventory:adjust`、`pricing:change`、`returnOrder:read`、`returnOrder:create`），`admin-nav.ts`、`seed.ts`、迁移 SQL 三处权限同步。
- **API 与页面**：tRPC `returnOrder.*`（list/get/returnableOrders/exchangeSkus/create）、`inventory.*`（stocktakeCandidates/stocktakes/stocktake/createStocktake）、`pricing.*`（changeBatch/priceChanges）；员工端 REST `GET/POST /api/retail/staff/returns`、`GET/POST /api/retail/staff/stocktakes`（按门店裁剪）。管理端新增 `/returns`、`/stocktakes`、`/price-changes`；员工端 `/staff` 新增「退换货」「盘点」Tab 与订单卡片「退换货」入口。

**验证**：
- 全新隔离库 `migrate deploy` 全量迁移通过（含新迁移），`prisma migrate diff --from-config-datasource --to-schema` 输出 `-- This is an empty migration.`（无差异）。
- `pnpm type-check`、`pnpm lint`、`pnpm format:check` 通过；`pnpm test` 全量通过（api 1320 passed / 49 skipped，shared 与 admin 同跑；含新增 `m3-returns-stocktake-pricing.integration.spec.ts` 10 例真实 PostgreSQL 集成测试与业绩冲销单测）。
- 集成测试覆盖：退货回补原 SALE 库位、按原成交价退款、原单状态不改写、部分退后可退数量递减、超退/重复明细/非门店单/未支付单/跨店 scope 拒绝、并发超退只成功一次、换货生成新单（系统价/占库/归属操作员工）与换入库存不足整单回滚、业绩按原销售员工冲销、盘点差异 ADJUST 流水与零差异不写流水、实点为负/重复 SKU 拒绝、批量改价审计与缺原因/重复/归档拒绝、单款/SKU 改价审计与恢复款价 null。
- 浏览器走查（2026-12-20，本地 API + 管理端 + 隔离种子库）：
  - 管理端 `/price-changes` 批量改价 6 款（8.5 折、原因必填）→ 列表出现同批号 `PC…` 6 条审计（原价/新价/原因/操作人）。
  - 管理端 `/returns` 对已支付门店单 `SO-SEED-0017` 退货 1 件 → 退款 ¥329.00、生成 `RT…` 退货单，`stock_movements` 出现 `RETURN` 流水（ADMIN 操作），原订单状态仍为已支付。
  - 管理端 `/stocktakes` 对总仓盘盈 1 件 → 生成 `ST…` 盘点单（系统 8 / 实点 9 / 差异 +1，原因留痕）。
  - 员工端 `/staff/login` devOpenid `linxiao` 登录 →「盘点」Tab 扫码加入本店 SKU、实点 2 过账生成盘盈 +2；「本店订单」对已支付单登记退货 →「退换货」Tab 出现新退货单；员工端「退换货」Tab 同时可见管理端登记的本店退货。
  - 截图：`screenshots/m3r-returns.png`、`m3r-stocktakes.png`、`m3r-price-changes.png`、`m3r-staff-returns.png`（已 gitignore）。

**待主人确认的口径**：
- 退换货：仅门店单走门店退换、原单状态不改写、退款按原成交价快照、换货生成 PENDING 新单（不自动抵扣差价，按正常收款/交付流程）是否符合预期；是否需要在退货单上直接结算差价或支持跨店退货。
- 盘点：建单即过账（无草稿/复盘/审批环节）、差异必填原因、员工可盘本店是否可接受；是否需要盘点草稿或总部复核。
- 改价：批量改价仅支持款级价 / SKU 覆盖价且立即生效、原因必填、单款/SKU 改价默认原因；是否需要定时生效/撤销、权限是否收紧到总部特定角色、是否需要重打价签联动。
- 业绩：退货按退货日期冲销原单销售员工（不回溯调整原销售日、不扣订单数）是否符合考核口径。

### 4.5 M4 落地记录与验证（2026-12-20，不依赖微信配置部分）

**M4 拆解（先做 vs 等外部参数）**：
- **本次已做（不依赖微信/支付配置）**：支付即连接中自有数据部分（订单支付后顾问指向卖方、结果页顾问卡的数据与前端渲染）、试穿反馈（员工端记录 + 管理端查看 + 可选写客户记忆）、交付回访任务（事件/规则/员工端待办/管理端查看）。
- **等外部参数（本次仅留好接口与降级）**：微信 JSAPI 支付/回调真机（`markPaidByOrderNo` 钩子已接，但真实回调需商户号）；小程序 AppID/Secret（真实领取码 `claim-qr`、结果页真机、员工端 code2Session）；企微 CorpID/Secret（加微回调、OneID 真实打通、侧边栏真实待办——本次用 OneID 已关联 Contact 兜底）；员工端独立小程序 appId（当前沿用 admin 移动 H5 `/staff`）；已购未加微清单（依赖企微好友数据，待加微链路真实可用后做）。

**范围与实现**：
- **支付即连接 / 顾问指向卖方**：`AdvisorAssignService.assignBySeller`——支付成功（`markPaidByOrderNo` / `markOfflinePaid`）且订单有 `salesEmployeeId` 时调用；新客（无 ACTIVE 分配且无有效 Contact 归属）建 `AdvisorAssignment(source=STORE_SALE, reason=SELLER)` 并空写 `Contact.ownerEmployeeId`；已有 ACTIVE 分配、已有有效 Contact 归属（老客）保持不变；非小程序用户（仅 `contactId`）只空写归属；卖方停用跳过。`isEmployeeAvailable` 放宽为只判 `isActive`（D2 兜底员工无 `wecomUserid` 不被 resolve 收回，候选池仍要求可投递）。小程序 `pages/order/result.vue` 支付成功调用 `advisorApi.get('MALL')` 展示专属顾问卡（`delivery` 为空时仅展示姓名，不渲染加好友按钮）。
- **试穿反馈**：新增 `TryOnFeedback` 模型（`fit: TOO_LARGE/EXACT/TOO_SMALL`，可关联 `userId`/`contactId`/`orderId`）。员工端 `GET/POST /api/retail/staff/try-ons`（校验吊牌码非占位/未删，关联订单校验本店）；有身份时复用 `ContactMemoryService.upsertManual` 写 `sourceType='tryon'` 的记忆（人工锁定），无身份散客仅留档；管理端 tRPC `connect.tryOns`（权限 `tryon:read`）+ `/try-ons` 只读列表（试穿结果筛选/搜索）。
- **回访任务**：新增 `RetailFollowUpTask` 模型（`(orderId, taskType)` 幂等，`status: PENDING/DONE/DISMISSED`）。`confirmDelivery` 完成时发统一事件 `trade.order_delivered`（`EVENT_SOURCES` 加 `retail`，`event-catalog.ts` 注册并导出 `OrderDeliveredPayload`），规则引擎新增 `WEAR_FOLLOW_UP` 规则（默认延迟 3 天，可运营改延迟/标题/启停；事件无 `contactId` 时用 `userId` 经 OneID 找关联 Contact 建 `CopilotTask` 供侧边栏）；同时 `RetailFollowUpService.createForDeliveredOrder` 给归属卖方建员工端待办（无归属员工跳过，规则停用跳过，重复交付幂等）。员工端 `GET /api/retail/staff/followups`、`POST /api/retail/staff/followups/:id/complete`（`action: sent|dismissed`，只允许处理自己的任务，CAS 防并发）；管理端 tRPC `connect.followUps`（权限 `followup:read`）+ `/followups` 只读列表（状态筛选/搜索）。员工端「回访任务」Tab 展示标题/订单/顾客/到期状态，操作需二次确认并提示「系统不自动发送消息，由员工本人确认后联系顾客」（铁律一）。
- **迁移与权限**：`20261220061054_add_m4_connect`（模型/枚举/可空关系 + 权限 INSERT `tryon:read`、`followup:read` + `copilot_task_rules` 规则行 INSERT `WEAR_FOLLOW_UP`）；`admin-nav.ts`、`GRANT_GROUPS`、`seed.ts`、`enums.ts` 同步。

**验证**：
- 迁移在本地库应用成功，`prisma migrate diff --from-config-datasource --to-schema` 输出 `This is an empty migration`，`prisma migrate status` 显示 87 个迁移且数据库最新。
- `pnpm sync`、`pnpm type-check`、`pnpm lint`、`pnpm format:check` 通过；`pnpm --filter @myself/api test` 116 个测试文件 / 1349 例全绿（含新增 `m4-connect.integration.spec.ts` 真实 PostgreSQL 集成测试与 `follow-up.service.spec.ts` 5 例规则配置单测：支付即连接新客/老客/已有企微归属、确认交付生成回访任务与事件、重复交付幂等、员工端完成/忽略仅一次、试穿写 ContactMemory/散客留档/筛选；`advisor-assign.service.spec.ts` 新增 assignBySeller 与无 wecomUserid 员工粘性 8 例；规则引擎新增 WEAR_FOLLOW_UP / userId→Contact 2 例）。
- 浏览器走查（2026-12-20，本地 API + 管理端 + 真实库）：管理端 `/try-ons` `/followups` 菜单与只读列表正常显示；员工端 `/staff` 记录试穿反馈后列表即时刷新、管理端 `/try-ons` 同步可见；员工端「回访任务」Tab 展示已到期任务，点「已完成回访」二次确认后状态变「已回访」并持久化。
- 浏览器截图：`screenshots/m4-try-ons-data.png`、`screenshots/m4-followups-data.png`、`screenshots/m4-staff-tryons.png`、`screenshots/m4-staff-followups-done.png`（已 gitignore）。

**未做 / 待外部参数**：
- 真实微信支付商户号与回调：真实 JSAPI 支付入账后顾问指向卖方已接在 `markPaidByOrderNo`，需商户号与回调配置后真机验证。
- 小程序 AppID/Secret：真实 `claim-qr` 领取码、支付结果页在微信内的顾问卡（含 `AdvisorCell` 插件/二维码投递）需真机验证。
- 企微 CorpID/Secret：加微回调、真实 OneID 打通与侧边栏待办（当前规则引擎已支持 `userId` 反查已关联 Contact）、已购未加微清单需企微配置后补/验证。
- 员工端独立小程序 appId：当前员工端以 admin 移动 H5 `/staff` 交付并通过走查；独立工程待 appId 就绪。

### 4.6 M5 落地记录与验证（2026-12-20，不依赖外部配置部分）

**M5 拆解（先做 vs 等外部参数）**：
- **本次已做（自有数据可离线/本地验证）**：缺货登记与到货通知任务（调拨收货 / 采购入库同事务匹配）、新品任务、换季任务草稿（管理端手动 + 服务端定时调度）、沉默召回任务（管理端手动 + 服务端定时调度）、复购经营看板（营收/订单/客单价、复购率、按门店/员工聚合、漏斗）。所有触达动作均只生成任务与话术草稿，由员工本人在员工端点「已发送（本人确认）」或「忽略」，系统内无任何发送调用（铁律 6）。
- **等外部参数（本次留好接口/占位与降级）**：真实微信/企微消息发送通道与模板消息、真实支付回调（看板数据当前来自 `orders` 已有字段与线下收款标记）、企微好友关系与加微率（看板返回 `{available:false, reason}` 占位，只观察不考核）、已购未加微清单；换季调度季节标签按上海时区推导（若需自定义上新日期/多季划分再扩展）。

**范围与实现**：
- **缺货登记 `StockInterest`**：员工端 `GET/POST /api/retail/staff/stock-interests`（可按吊牌码/SKU、顾客称呼、联系方式、备注登记；同店同 SKU 已有 PENDING 且有身份时复用返回 `duplicate:true`）；管理端 tRPC `repurchase.stockInterests` + `/stock-interests` 列表。调拨收货（`TransferService.receive`）与采购入库（`PurchaseService.receive`）在同一事务内调用 `StockInterestService.notifyArrival(tx, locationId, arriving)`：匹配到货库位的 PENDING 登记 → CAS 置 `NOTIFIED` → 生成 `ARRIVAL_NOTICE` 任务（`dedupeKey = ARRIVAL:{interestId}` 幂等，P2002 忽略）。
- **统一触达任务 `RetailOutreachTask`**：类型 `ARRIVAL_NOTICE` / `NEW_ARRIVAL` / `SEASON_CAMPAIGN` / `RECALL`，状态 `PENDING` / `DONE` / `DISMISSED`，`dedupeKey` 唯一；`draftMessage` 系统起草、`sentMessage` 为员工本人编辑确认后的文案；`doneAt`/`handledBy` 记录确认人与时间。员工端 `GET /api/retail/staff/outreach-tasks`、`POST /api/retail/staff/outreach-tasks/:id/complete`（CAS 只允许处理本人 PENDING 任务）。管理端 `repurchase.outreachTasks` + `/outreach-tasks` 列表（可筛选类型/状态，展示草稿与确认文案）。
- **新品任务**：管理端 `repurchase.generateNewArrivalTasks`（按已上架 `productId` 生成）——匹配同分类（有分类时）且买过同尺码的历史支付顾客，归因 `salesEmployeeId ?? contact.ownerEmployeeId`，`dedupeKey = NEW_ARRIVAL:{productId}:{customerKey}` 幂等；默认话术由 `outreach-copy.ts` 起草。
- **换季草稿**：管理端 `repurchase.createSeasonCampaign` + `/repurchase` 弹窗填写名称/季节/品类/尺码/模板（支持 `{{customerName}} {{storeName}} {{employeeName}} {{season}} {{category}} {{name}}`）；`RetailCampaign` 记录草稿，按历史购买筛选圈定顾客只建 `SEASON_CAMPAIGN` 任务（`SEASON:{campaignId}:{customerKey}`），不发送；无归属/停用员工跳过。**服务端定时调度 `SeasonSchedulerService`**：`@Cron('30 6 * * *', { timeZone: 'Asia/Shanghai' })` 每日 06:30 错峰检查，距最近一份定时换季草稿（`scheduleKey not null`）不足 `intervalDays`（默认 180 天）则跳过；季节标签按上海时区推导（3–8 月 `${year}春夏`，9–12 月 `${year}秋冬`，1–2 月 `${year-1}秋冬`），以 `SEASON:{季节}:{上海日期}` 写入 `RetailCampaign.scheduleKey` 可空唯一列作为幂等键（并发 P2002 回查返回已有草稿）；调用同一 `createSeasonCampaign(null, input, { trigger: 'SCHEDULER', scheduleKey })`，无归属顾客时不建空草稿（手动创建保持原行为），任务 `payload` 记录 `trigger` / `scheduleKey` / `generatedBy`，仍只建待员工本人确认草稿。平台参数「换季草稿调度」组：`RETAIL_SEASON_CRON_ENABLED`（默认开启）、`RETAIL_SEASON_INTERVAL_DAYS`（默认 180，1–365 整数）、`RETAIL_SEASON_CATEGORY`（默认空）、`RETAIL_SEASON_SIZE`（默认空）、`RETAIL_SEASON_MESSAGE_TEMPLATE`（留空用默认文案），非法/超长值回退默认并告警；管理端 `repurchase.seasonSchedule` 返回当前配置。
- **沉默召回**：管理端 `repurchase.generateRecallTasks` 手动扫描 + 服务端 `RecallSchedulerService` 定时扫描（`@Cron('0 6 * * *', { timeZone: 'Asia/Shanghai' })` 每日 06:00）。个人周期 = 相邻支付单平均间隔（<2 单回落默认 60 天），阈值 `cycle × 1.5`；低打扰：同人已有 PENDING 任务或同 `RECALL:{customerKey}:{lastOrderId}` 不重复生成，同一顾客距上次召回任务创建不足冷却天数（默认 30 天，0 关闭）不再生成；无归属/停用员工跳过。手动与定时共用同一份平台参数配置（`RETAIL_RECALL_CRON_ENABLED` 默认开启、`RETAIL_RECALL_DEFAULT_CYCLE_DAYS` 默认 60、`RETAIL_RECALL_MULTIPLIER` 默认 1.5、`RETAIL_RECALL_COOLDOWN_DAYS` 默认 30，非法值回退默认并告警），均只生成待员工本人确认的召回草稿任务，不进入真实发送通道；`payload.trigger` 区分 `MANUAL` / `SCHEDULER`，重入保护与 `dedupeKey` 保证幂等。
- **复购经营看板 `RepurchaseDashboardService`**：`repurchase.dashboard`（权限 `repurchase:read`，默认最近 90 天）用三条 CTE SQL 计算营收/订单/客单价、90 天复购率（窗口内支付且已识别顾客中，此前买过或窗口内 ≥2 单占比，按窗口内首单门店/员工归因，散客排除）、按门店/按员工聚合、漏斗（支付单 → 支付顾客 → 记忆顾客 → 已完成回访任务 → 已确认复购触达 → 复购顾客）；企微加微指标返回 `{available:false, reason:'待企微配置，仅观察不考核'}` 占位；管理端 `/repurchase` 展示卡片、漏斗、按门店/员工表格与生成按钮。
- **迁移与权限**：`20261220120000_add_m5_repurchase_ops`（`prisma migrate diff` 生成 + 权限 INSERT `repurchase:read`、`repurchase:manage`）；`admin-nav.ts`（交易组新增复购经营/复购任务/缺货登记）、`GRANT_GROUPS`、`seed.ts`、`enums.ts` 同步。沉默召回调度只新增 `SystemSetting` 平台参数（`settings-catalog.ts` 新分组 `retail-recall`），无 Schema 迁移；换季草稿调度新增迁移 `20261221120000_add_m5_season_schedule`（`retail_campaigns.schedule_key TEXT` 可空唯一列）与平台参数分组 `retail-season`。
- **前端**：管理端新增 `/repurchase`、`/outreach-tasks`、`/stock-interests`（复用 `StandardListPage`）；`/repurchase` 展示沉默召回定时调度状态（每日 06:00 Asia/Shanghai、阈值与冷却天数，来自 `repurchase.recallSchedule`）与换季草稿定时调度状态（每日 06:30 Asia/Shanghai、周期天数与默认筛选，来自 `repurchase.seasonSchedule`）；员工端 `/staff` 新增「复购任务」Tab（草稿可编辑、二次确认「已发送（本人确认）」/「忽略」、本店缺货登记列表、扫码开单缺货行可登记缺货）。

**验证**：
- 迁移在本地库应用成功，`prisma migrate diff --from-config-datasource --to-schema` 输出 `This is an empty migration`，`prisma migrate status` 显示 91 个迁移且数据库最新；`prisma db seed` 成功。
- `pnpm sync`、`pnpm type-check`、`pnpm lint`、`pnpm format:check` 通过；`pnpm --filter @myself/api test` 122 个测试文件 / 1401 例全绿（含 `m5-repurchase.integration.spec.ts` 真实 PostgreSQL 集成测试 6 例：缺货登记→调拨收货→到货任务幂等→员工确认；新品匹配与幂等；换季只建任务且员工确认；定时换季同 scheduleKey 幂等；召回阈值/低打扰/幂等；看板复购率/归因/散客排除/加微占位/记忆漏斗；`recall-scheduler.service.spec.ts` 8 例与 `season-scheduler.service.spec.ts` 15 例：默认/覆盖/非法配置回退、开关关闭跳过、调用同一 service 且 trigger=SCHEDULER、周期跳过/恢复、异常捕获、重入保护、`@Cron` 元数据与上海时区季节/日期边界；`outreach-task.service.spec.ts` 8 例：召回冷却 3 例 + 换季草稿 scheduleKey 幂等/空草稿跳过/手动行为/P2002 并发 5 例）。
- 迁移检查：临时全新库 `prisma migrate deploy` 91 个迁移全部应用通过；`prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` 输出空迁移（无差异）；临时库清理完毕。本次新增可空唯一列 `retail_campaigns.schedule_key`。
- 浏览器走查（2026-12-20，本地 API + 管理端 + 真实库）：
  - 既有 M5 走查：管理端 `/repurchase` 看板数据、按门店/员工表、漏斗与加微占位正常；生成换季草稿 3 条任务、召回扫描新建 1 条；员工端 `/staff` 「复购任务」Tab 展示任务，编辑草稿后点「已发送（本人确认）」二次确认 → 状态变「已确认发送」并记录确认文案，管理端 `/outreach-tasks` 同步显示 `已确认发送`；员工端登记缺货 → 本店缺货列表与管理端 `/stock-interests` 均出现 `等到货` 记录。
  - 本次定时召回调度：管理端 `/repurchase` 草稿生成卡片展示「沉默召回服务端定时扫描：每日 06:00（Asia/Shanghai）；阈值 = 个人周期（默认 60 天）× 1.5；同顾客 30 天内不重复生成；只建草稿任务，系统不发送消息」；平台参数「业务规则」Tab 出现「沉默召回调度」组（开关默认开启、默认复购周期 60 天、阈值倍率 1.5、低打扰冷却 30 天）。
  - 换季草稿定时调度（2026-12-21）：管理端 `/repurchase` 草稿生成卡片展示「换季草稿服务端定时扫描：每日 06:30（Asia/Shanghai）；每 180 天最多自动生成一份，按上海时区当前季节（如 2026秋冬）圈定历史购买顾客；只建草稿任务，系统不发送消息」；平台参数「业务规则」Tab 新增「换季草稿调度」组（开关默认开启、周期 180 天、默认品类/尺码、文案模板）；`repurchase.seasonSchedule` 返回 200 且配置默认值一致。
- 浏览器截图：`screenshots/m5-repurchase-dashboard.png`、`screenshots/m5-outreach-tasks.png`、`screenshots/m5-outreach-tasks-done.png`、`screenshots/m5-stock-interests.png`、`screenshots/m5-recall-scheduler.png`、`screenshots/m5-season-scheduler.png`（已 gitignore）。

**未做 / 待外部参数**：
- 真实消息发送通道（企微/微信模板消息、短信等）：当前只生成草稿由员工本人复制到企微/微信手动发送并点确认；发送通道需主人确定通道类型与参数后接入，接入后仍须保持「人确认后发送」。
- 企微好友关系与加微率：看板加微指标为占位 `{available:false}`；需企微 CorpID/Secret 与好友回调打通后补数，且只观察不考核。
- 已购未加微清单：依赖企微好友数据，待真实加微链路可用后做。
- 真实支付回调与退换货/盘点/改价口径：看板基于现有订单状态与线下收款登记；退款/退货冲减营收与真实支付回调入账待后续口径确定。
- 外部参数清单（与 M4 共用）：小程序 AppID/Secret、微信支付商户号及回调、企微 CorpID/Secret、员工端独立小程序 appId、真实消息发送通道参数。

## 5. 风险与未决

| 项                    | 说明                                                       | 处理                                                                              |
| --------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `CartItem` 唯一键切换 | 破坏性约束变更                                             | 迁移生成默认 SKU + 回填；先本地验证                                               |
| 旁路建单              | `gift.service.ts`、`coupon.service.ts` 绕过 `OrderService` | M1 不接库存；礼品/兑换卡不属于服装 SKU，M1 后在确认页补选码（assessment.md §6.7） |
| KF 建单               | 客服链路没有选码能力                                       | M1 不扣库存；真实 SKU 商品缺 `skuId` 时显式拒绝建单，绝不静默用占位 SKU 扣减      |
| 门店单                | M1 没有门店入库来源                                        | 库存接线推迟 M3；M1 POS 仍可卖存量商品，真实 SKU 商品需等员工端扫码开单           |
| 事件白名单            | 未登记事件被丢弃                                           | 交付完成/调拨到店/缺货登记在 M3/M4 登记，M1 不新增                                |
| 如故存量数据          | demo 护肤商品会生成默认 SKU                                | 数据仅用于开发；期初导入会重建服装商品                                            |
| 真机与外部平台        | S1–S6 无法在本地完成                                       | M0 待办，等商家/真机                                                              |

## 6. 本轮不做

- 员工端小程序（M3；M1 的零售 REST 控制器为它铺路）。
- 调拨、盘点、门店销售、业绩（M3）。
- 真实打印机接入、真实采购单识别准确率验收（S2/S5 外部条件）。
- 业绩报表、顾问指向卖方、回访任务（M3/M4）。
- 退换货、盘点、改价（M3 起；M1 只留 `ADJUST` 流水类型与权限点）。
- 到店自提、门店发货（D5 后置）。
- 多租户、加盟分账（范围外）。
