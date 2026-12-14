# AGENTS.md - MYSELF 服装线 Monorepo 开发指南

## 🎯 产品定位

**MYSELF 服装线**：服装连锁的零售与私域经营系统——采购、库存、调拨、门店扫码开单，接到企微私域复购。从如故 `weSale@2c5d7bf` 分叉；私域底座原样复用，进销存新建。单实例售卖（每商家一套部署）。

### 核心能力

- 🔨 采购闭环：拍采购单识别、校对、验货入库、定价、价签、上架（M2）
- 🔨 库存：总仓与门店两级，余额 + 只追加流水，调拨发货与收货（M1/M3）
- 🔨 门店销售：扫吊牌开单、业绩归属、扫码支付、确认交付（M3）
- ✅ 私域底座（如故）：企微侧边栏 Copilot、客户画像与记忆、任务规则引擎、群发/朋友圈
- ✅ 小程序商城：浏览 → 下单 → JSAPI 支付闭环（M1 加色码选择）
- ✅ 完整 RBAC 权限系统 + 三套身份面（Admin / 小程序 User / 企微 Member）

### 角色分工

- 整体方案：`docs/apparel/assessment.md`（决策 D1–D13 在此）
- 产品逻辑：`docs/apparel/product-plan.md`；实施计划：`docs/apparel/implementation-plan.md`
- 进度台账：`docs/ROADMAP.md`；工程规范：本文件 + `CLAUDE.md`

---

## 🛠 技术栈

| 端           | 技术栈                                       |
| ------------ | -------------------------------------------- |
| **Backend**  | NestJS + tRPC + Prisma + PostgreSQL          |
| **Admin UI** | React 18 + Refine + Ant Design + tRPC Client |
| **Miniapp**  | uni-app + Vue 3 + TypeScript                 |
| **Monorepo** | pnpm Workspace + Turborepo                   |

---

## 🏗 Monorepo 规范

### 依赖规则

- `apps/*` 引用 `infra/*` 必须使用 `workspace:*` 协议
- `infra/` 包严禁引用 `apps/` 内容
- 通用工具优先在根目录或 `infra/shared` 统一管理

### 目录职责

```
apps/
├── api/          # NestJS 后端，业务逻辑在 *.service.ts（零售在 modules/retail/）
├── admin/        # Refine 前端，tRPC 强类型调用
├── miniapp/      # uni-app 顾客小程序，RESTful API
└── sidebar/      # 企微侧边栏 H5
infra/
├── database/     # Prisma Schema + Client
└── shared/       # Zod Schema + 类型定义
```

---

## 💻 快速命令

### 基础操作

```bash
pnpm install                    # 安装依赖
pnpm dev                        # 启动全部服务（API + Admin + Miniapp）
pnpm build                      # 构建全部项目
```

### 单独启动

```bash
pnpm --filter @myself/api dev       # 后端
pnpm --filter admin dev             # Admin 前端
pnpm --filter @myself/miniapp dev   # 小程序 H5
pnpm --filter @myself/miniapp dev:mp-weixin  # 微信小程序
pnpm --filter @myself/sidebar dev   # 企微侧边栏
```

### 数据库操作

```bash
pnpm --filter @myself/database prisma generate   # 生成 Client
pnpm --filter @myself/database prisma migrate dev # 运行迁移
pnpm --filter @myself/database prisma db seed     # 执行 Seed（推荐使用 /seed-data）
```

**⚠️ 重要：Prisma Seed 问题解决方案**

由于 Prisma 7.x 和某些 adapter 配置存在兼容性问题，**推荐使用 SQL 脚本直接创建假数据**：

1. 使用 `/seed-data` command 或根目录脚本一键填充（推荐）：

   ```bash
   ./scripts/seed-mock.sh   # 幂等，可反复执行；同时同步 mock 图片到 API 静态目录
   ```

2. 或手动按序执行四份 SQL（外键依赖顺序，详见 `/seed-data` skill）：

   ```bash
   for f in seed-base seed-kf seed-mall seed-copilot; do
     docker exec -i postgres psql -U xinnix -d myself -v ON_ERROR_STOP=1 \
       < infra/database/prisma/$f.sql
   done
   ```

**Seed 脚本位置**（如故遗留的护肤 mock 数据，服装线数据待 M1 重建）：

- `infra/database/prisma/seed-base.sql` - 管理端（Admin、Role、Permission）
- `infra/database/prisma/seed-kf.sql` - 微信客服链路（访客/会话/消息）
- `infra/database/prisma/seed-mall.sql` - 商城（商品/礼品/用户/订单/积分）
- `infra/database/prisma/seed-copilot.sql` - Copilot 层（知识库/复购任务/话术快照）
- `infra/database/prisma/mock-assets/` - mock 图片源（uploads/ 被 gitignore，由脚本同步）

**测试账号：**

- 管理端：superadmin@example.com / password123
- 小程序：user@example.com / password123

````

---

## ✍️ 核心规范

### 1. 编码风格

**后端 CRUD 模式：**
```typescript
// 必须继承 BaseService
export class ProductService extends BaseService<Product> {
  constructor(prisma: PrismaService) {
    super(prisma, "product");
  }
}
````

**命名规范：**

- 文件：`feature-name.service.ts`（小写横杠）
- TS 变量：`camelCase`
- 数据库字段：`snake_case`
- tRPC 路由：与 Prisma 模型名对齐

**SSOT 原则：**

- `schema.prisma` 是唯一的模型真理源
- `infra/shared` 是唯一的验证真理源
- 所有端共享 `@myself/shared` 类型

### 2. 双用户认证体系

**Admin 用户（管理后台）：**

- 表：`admins`
- 权限：RBAC 角色-权限系统
- Token：`{ sub, email, type: 'admin' }`

**User 用户（小程序）：**

- 表：`users`
- 登录：微信登录 / 邮箱注册
- Token：`{ sub, email, type: 'user' }`

**关键约束：**

- ⚠️ JWT Strategy 自动识别用户类型
- ⚠️ 小程序用户无权访问管理端路由
- ⚠️ Token 必须包含 `type` 字段

### 3. 数据隔离原则

- Admin 用户可访问所有数据
- User 用户只能访问自己的数据（`where: { userId: user.id }`）
- 创建时自动注入当前用户 ID

### 4. 小程序规范

- 统一使用 `src/utils/http.ts` HTTP 客户端
- API 端点在 `src/config/api.ts` 统一管理
- 每个模块独立 API 文件 `src/api/*.ts`
- 详细规范见：`apps/miniapp/CLAUDE.md`

---

## 📝 工作流程

### 开发前必读

1. 阅读 `docs/product/prd.md`（SSOT）了解产品定义
2. 对照 `docs/ROADMAP.md` 确认当前阶段
3. 使用 `/genModule <name>` 生成模块骨架

### 开发后必做

1. 更新 `docs/ROADMAP.md` 进度台账

---

## 🤖 Agent Skills

### 模块生成

- `/genModule <name>` - 生成完整 CRUD 模块（Schema → Service → Router → UI）

### 开发辅助

- `/sync` - 同步工作区
- `/db-migrate` - 数据库迁移
- `/build-all` - 构建全部
- `/start-all` - 启动全部服务
- `/start-mini` - 启动小程序

### 代码质量

- `/simplify` - 简化代码，提升复用性
- `/type-check` - TypeScript 类型检查

---

## 📚 参考文档

- **整体方案（SSOT）**：`docs/apparel/assessment.md`
- **产品逻辑**：`docs/apparel/product-plan.md`
- **实施计划**：`docs/apparel/implementation-plan.md`
- **路线图与进度台账**：`docs/ROADMAP.md`
- **上游如故 PRD 基线**：`docs/product/prd.md`（服装线差异以 `docs/apparel/` 为准）
- **系统设计规范**：`docs/dev/system-spec.md`
- **部署**：`docs/ops/deployment.md`；**环境变量**：`docs/ops/env-configuration-guide.md`
