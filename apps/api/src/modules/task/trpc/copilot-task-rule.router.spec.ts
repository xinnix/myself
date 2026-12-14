import { describe, expect, it } from 'vitest';
import {
  COPILOT_TASK_RULE_DEFS,
  COPILOT_TASK_RULE_EVENT_TYPES,
  UpdateCopilotTaskRuleSchema,
} from '@myself/shared';

/**
 * 任务规则登记表契约（反哺 item 25）：update strict 只放行四个可配字段；
 * 逻辑字段（action/taskType/closeTaskTypes 等）不可改——规则逻辑恒在代码。
 */

describe('UpdateCopilotTaskRuleSchema（strict 四参数）', () => {
  it('放行四个可配字段（启停/延迟/标题/派单）', () => {
    const parsed = UpdateCopilotTaskRuleSchema.safeParse({
      enabled: false,
      delayMinutes: 60,
      titleTemplate: '自定义标题',
      assignTo: 'CONTACT_OWNER',
    });
    expect(parsed.success).toBe(true);
  });

  it('partial：允许只改启停', () => {
    const parsed = UpdateCopilotTaskRuleSchema.safeParse({ enabled: true });
    expect(parsed.success).toBe(true);
  });

  it('strict 拒绝逻辑字段（action/taskType 不可经后台改动）', () => {
    expect(UpdateCopilotTaskRuleSchema.safeParse({ enabled: true, action: 'CLOSE' }).success).toBe(
      false,
    );
    expect(
      UpdateCopilotTaskRuleSchema.safeParse({ enabled: true, taskType: 'FOLLOW_UP' }).success,
    ).toBe(false);
    expect(
      UpdateCopilotTaskRuleSchema.safeParse({ enabled: true, eventType: 'trade.order_paid' })
        .success,
    ).toBe(false);
  });

  it('延迟上限 90 天（129600 分钟），下限 0', () => {
    expect(UpdateCopilotTaskRuleSchema.safeParse({ delayMinutes: 129_600 }).success).toBe(true);
    expect(UpdateCopilotTaskRuleSchema.safeParse({ delayMinutes: 129_601 }).success).toBe(false);
    expect(UpdateCopilotTaskRuleSchema.safeParse({ delayMinutes: -1 }).success).toBe(false);
  });

  it('assignTo 只放行白名单值（CONTACT_OWNER）', () => {
    expect(UpdateCopilotTaskRuleSchema.safeParse({ assignTo: 'GUIDE' }).success).toBe(false);
    expect(UpdateCopilotTaskRuleSchema.safeParse({ assignTo: 'HQ' }).success).toBe(false);
  });

  it('三参数可写 null = 清除覆盖回落代码默认（管理端清空字段保存）', () => {
    const parsed = UpdateCopilotTaskRuleSchema.safeParse({
      delayMinutes: null,
      titleTemplate: null,
      assignTo: null,
    });
    expect(parsed.success).toBe(true);
    // enabled 不可为 null（启停只有 true/false）
    expect(UpdateCopilotTaskRuleSchema.safeParse({ enabled: null }).success).toBe(false);
  });
});

describe('COPILOT_TASK_RULE_DEFS 结构自检（防漂移）', () => {
  it('同事件多规则靠 taskType 区分：同一 (eventType, taskType) 不重复（含 CLOSE 的 NULL）', () => {
    const keys = COPILOT_TASK_RULE_DEFS.map((d) => `${d.eventType}|${d.taskType ?? 'CLOSE'}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('CREATE 规则必须带 taskType/sourceType/sourceKey；CLOSE 必须带 closeTaskTypes/closeMatchKey', () => {
    for (const def of COPILOT_TASK_RULE_DEFS) {
      if (def.action === 'CREATE') {
        expect(def.taskType, def.name).toBeTruthy();
        expect(def.sourceType, def.name).toBeTruthy();
        expect(def.sourceKey, def.name).toBeTruthy();
      } else {
        expect(def.closeTaskTypes?.length, def.name).toBeGreaterThan(0);
        expect(def.closeMatchKey, def.name).toBeTruthy();
      }
    }
  });

  it('事件键全部在白名单内（白名单 ⊆ EVENT_CATALOG 由 shared 编译期保障）', () => {
    const whitelist = COPILOT_TASK_RULE_EVENT_TYPES as readonly string[];
    for (const def of COPILOT_TASK_RULE_DEFS) {
      expect(whitelist.includes(def.eventType), def.eventType).toBe(true);
    }
  });
});
