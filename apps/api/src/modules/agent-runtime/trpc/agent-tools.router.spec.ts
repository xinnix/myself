import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createCaller } from '../../../test/prisma-mock';
import { ToolRegistryService } from '../services/tool-registry.service';
import type { AgentToolDef } from '../tools/types';
import { agentToolsRouter } from './agent-tools.router';
import { KF_TOOL_REGISTRY } from '../../wechat-kf/kf-tokens';
import { MALL_TOOL_REGISTRY } from '../../assistant/assistant.tokens';

/**
 * 工具内省 router 测试：scope → 注册表 DI token 映射（boss=全局 / kf=KF_TOOL_REGISTRY /
 * mall=MALL_TOOL_REGISTRY）+ platform 元数据透出。
 * mall 渠道注册表在运行但曾未纳管——本组用例是纳管回归锚点。
 */
function makeDef(name: string, platform = 'myself'): AgentToolDef {
  return {
    name,
    label: name,
    platform,
    description: `${name} 说明`,
    inputSchema: z.object({ q: z.string().optional() }),
    execute: async () => ({}),
  };
}

describe('agentTools.getMany', () => {
  let app: { get: ReturnType<typeof vi.fn> };
  let bossRegistry: ToolRegistryService;
  let kfRegistry: ToolRegistryService;
  let mallRegistry: ToolRegistryService;
  /** caller 返回项的最小形状（内省 items 是纯元数据对象，非 AgentToolDef） */
  let caller: {
    getMany: (input?: Record<string, unknown>) => Promise<{
      items: Array<{ name: string; platform: string; parameters: Record<string, unknown> }>;
      total: number;
    }>;
  };

  beforeEach(() => {
    bossRegistry = new ToolRegistryService();
    bossRegistry.register([makeDef('query_sales_overview')]);
    kfRegistry = new ToolRegistryService();
    kfRegistry.register([makeDef('query_my_orders'), makeDef('create_package_order')]);
    mallRegistry = new ToolRegistryService();
    mallRegistry.register([makeDef('query_my_orders')]);

    app = {
      get: vi.fn((token: unknown) => {
        if (token === ToolRegistryService) return bossRegistry;
        if (token === KF_TOOL_REGISTRY) return kfRegistry;
        if (token === MALL_TOOL_REGISTRY) return mallRegistry;
        throw new Error(`未知 token: ${String(token)}`);
      }),
    };

    const { caller: c } = createCaller(agentToolsRouter, {
      app,
      user: { id: 'admin1', permissions: ['agentprofile:read'], roles: [] },
    });
    caller = c;
  });

  it('默认 scope=boss：取全局注册表', async () => {
    const res = await caller.getMany({});
    expect(app.get).toHaveBeenCalledWith(ToolRegistryService);
    expect(res.items.map((i: { name: string }) => i.name)).toEqual(['query_sales_overview']);
    expect(res.total).toBe(1);
  });

  it('scope=kf：按 KF_TOOL_REGISTRY token 取注册表', async () => {
    const res = await caller.getMany({ scope: 'kf' });
    expect(app.get).toHaveBeenCalledWith(KF_TOOL_REGISTRY);
    expect(res.items.map((i: { name: string }) => i.name)).toEqual([
      'query_my_orders',
      'create_package_order',
    ]);
  });

  it('scope=mall：按 MALL_TOOL_REGISTRY token 取注册表（mall 纳管回归锚点）', async () => {
    const res = await caller.getMany({ scope: 'mall' });
    expect(app.get).toHaveBeenCalledWith(MALL_TOOL_REGISTRY);
    expect(res.items.map((i: { name: string }) => i.name)).toEqual(['query_my_orders']);
    expect(res.total).toBe(1);
  });

  it('platform 字段透出（内省返回项含平台归属元数据）', async () => {
    const res = await caller.getMany({ scope: 'mall' });
    expect(res.items[0].platform).toBe('myself');
    expect(res.items[0].parameters).toMatchObject({ type: 'object' });
  });

  it('非 myself 平台的工具同样透出标注值', async () => {
    mallRegistry.register([makeDef('query_external_data', 'external')]);
    const res = await caller.getMany({ scope: 'mall' });
    const byName = Object.fromEntries(
      res.items.map((i: { name: string; platform: string }) => [i.name, i.platform]),
    );
    expect(byName.query_external_data).toBe('external');
    expect(byName.query_my_orders).toBe('myself');
  });
});
