<h1 align="center">MYSELF · 服装线</h1>

<p align="center">
  <strong>服装连锁零售与私域经营一体化 — 采购 · 库存 · 调拨 · 门店扫码开单 · 企微复购</strong>
</p>

---

一家服装连锁店，货从市场进来，分到几家门店卖掉，顾客买完被记住、在对的时间被想起来。本项目把这条链路收进一个系统：**货只录一次，卖货的人自动成为业绩和顾客的归属。**

本仓库从如故 `weSale@2c5d7bf` 分叉（D12），私域底座原样复用，进销存新建。产品方案见 [`docs/apparel/assessment.md`](docs/apparel/assessment.md)，产品逻辑见 [`docs/apparel/product-plan.md`](docs/apparel/product-plan.md)，概念演示见 [`demo/`](demo/README.md)。

## 当前状态

**M0 技术部分完成；M1 已落地；M2 采购闭环、M3 调拨与门店销售、M4 连接、M5 复购经营的不依赖外部配置部分已落地并本地验证。** 真实小程序 AppID/Secret、微信支付商户号、企微 CorpID/Secret、员工端独立 appId、真实消息发送通道与打印机/真实单据等外部条件待补。进度台账见 `docs/ROADMAP.md`，实施计划见 `docs/apparel/implementation-plan.md`。

## 五个入口

| 入口         | 谁用                     | 干什么                           | 状态               |
| ------------ | ------------------------ | -------------------------------- | ------------------ |
| 员工端小程序 | 采购员、库管、店长、店员 | 采购、验货、收货、扫码开单、回访 | 待建               |
| 顾客小程序   | 顾客                     | 逛、买、查订单、填偏好           | 已有（商城）       |
| 管理后台     | 总部、老板               | 定价、调货、看数                 | 已有（加零售菜单） |
| 企微侧边栏   | 店员                     | 和顾客聊，旁边有副驾             | 已有               |
| 企微客服 AI  | 顾客                     | 被动接待、查单                   | 已有               |

## 技术栈

| 端           | 技术                                         |
| ------------ | -------------------------------------------- |
| **Backend**  | NestJS + tRPC + Prisma + PostgreSQL + Redis  |
| **Admin UI** | React 18 + Refine + Ant Design + tRPC Client |
| **Miniapp**  | uni-app + Vue 3 + TypeScript                 |
| **Sidebar**  | Vite + React（企微 JS-SDK，@wecom/jssdk）    |
| **Monorepo** | pnpm Workspace                               |

## 目录结构

```
apps/
├── api/          # NestJS 后端（业务逻辑在 modules/*/services）
├── admin/        # Refine 管理后台
├── miniapp/      # uni-app 顾客小程序（商城 + 积分 + 客服入口）
└── sidebar/      # 企微侧边栏 H5（销售 Copilot）
infra/
├── database/     # Prisma Schema + 迁移 + Seed
└── shared/       # Zod Schema + 共享类型（@myself/shared）
docs/
├── apparel/      # 服装线方案与实施计划
├── product/      # 产品定义（含上游如故 PRD 基线）
└── dev/          # 系统设计与开发文档
demo/             # 概念演示（24 屏，离线可开）
```

## 快速开始

```bash
pnpm install
cp .env.example .env          # 填写数据库等基础配置
pnpm dev                      # 启动 API + Admin + Miniapp
```

业务配置（企微/客服/支付/LLM）登录后台后在 **系统设置 → 平台参数** 维护（DB 存储，热生效）。

## 铁律（任何功能不能绕开）

1. **价格以系统为准。** 店员不能改价。
2. **库存不为负。** 开单先占住，没付成自动放回。
3. **每一件货来去有据。** 库存只认流水，余额与流水同事务。
4. **业绩只认扫码开单的人。**
5. **卖的人就是顾问，老顾客归属不变。**
6. **发给顾客的每条消息都由人确认。** 系统只起草。
7. **加不加企微由顾客决定**，加微率只观察不考核。

## 文档

| 文档                                  | 内容                                               |
| ------------------------------------- | -------------------------------------------------- |
| `docs/apparel/assessment.md`          | 服装线整体方案（复用边界、数据模型、分期、决策）   |
| `docs/apparel/product-plan.md`        | 产品逻辑、角色、场景与 AI 分工                     |
| `docs/apparel/implementation-plan.md` | 实施计划（M0/M1 落地清单）                         |
| `docs/ROADMAP.md`                     | 路线图与进度台账                                   |
| `docs/product/prd.md`                 | 产品定义（上游如故基线；服装线差异以上面三份为准） |
| `docs/ops/deployment.md`              | 部署指南（Docker + 检查清单）                      |
| `CLAUDE.md` / `AGENTS.md`             | AI 辅助开发的工程规范                              |

## 架构要点

- **SSOT**：`schema.prisma` 唯一模型真理源，`infra/shared` 唯一验证真理源，各端共享 `@myself/shared`
- **三套身份面隔离**：Admin（RBAC）/ 小程序 User / 企微 Member
- **零售代码隔离**：进销存新代码集中在 `apps/api/src/modules/retail/`，对如故基线只做可空列手术
- **发送红线**：侧边栏所有发送动作由销售在企微客户端内逐条确认，系统内无任何自动发送逻辑
