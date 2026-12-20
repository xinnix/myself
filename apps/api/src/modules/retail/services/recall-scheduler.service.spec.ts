import { describe, expect, it, vi } from 'vitest';
import {
  RETAIL_RECALL_CRON_EXPRESSION,
  RETAIL_RECALL_RUN_LABEL,
  RETAIL_RECALL_TIMEZONE,
  RecallSchedulerService,
} from './recall-scheduler.service';

function createService(opts?: { settings?: Record<string, string>; generateImpl?: any }) {
  const settings = {
    get: vi.fn((key: string) => opts?.settings?.[key]),
  };
  const outreachTaskService = {
    generateRecallTasks: vi.fn(
      opts?.generateImpl ??
        (async () => ({
          asOf: new Date().toISOString(),
          scannedCustomers: 2,
          created: 1,
          skippedActiveRecall: 0,
          skippedCooldown: 0,
          skippedNotDue: 1,
          skippedNoAssignee: 0,
        })),
    ),
  };
  const service = new RecallSchedulerService(settings as any, outreachTaskService as any);
  return { service, settings, outreachTaskService };
}

describe('RecallSchedulerService', () => {
  it('默认配置：开启、60 天 × 1.5、冷却 30 天、每日 06:00 Asia/Shanghai', () => {
    const { service } = createService();

    expect(service.recallConfig()).toEqual({
      enabled: true,
      defaultCycleDays: 60,
      multiplier: 1.5,
      cooldownDays: 30,
      schedule: {
        expression: '0 6 * * *',
        runTime: '每日 06:00',
        timeZone: 'Asia/Shanghai',
      },
    });
  });

  it('读取平台参数覆盖阈值、冷却与开关', () => {
    const { service } = createService({
      settings: {
        RETAIL_RECALL_CRON_ENABLED: 'false',
        RETAIL_RECALL_DEFAULT_CYCLE_DAYS: '45',
        RETAIL_RECALL_MULTIPLIER: '1.8',
        RETAIL_RECALL_COOLDOWN_DAYS: '14',
      },
    });

    expect(service.recallConfig()).toMatchObject({
      enabled: false,
      defaultCycleDays: 45,
      multiplier: 1.8,
      cooldownDays: 14,
    });
  });

  it('非法配置回退默认值，不关闭扫描', () => {
    const { service } = createService({
      settings: {
        RETAIL_RECALL_DEFAULT_CYCLE_DAYS: '0',
        RETAIL_RECALL_MULTIPLIER: 'abc',
        RETAIL_RECALL_COOLDOWN_DAYS: '1.5',
      },
    });

    expect(service.recallConfig()).toMatchObject({
      enabled: true,
      defaultCycleDays: 60,
      multiplier: 1.5,
      cooldownDays: 30,
    });
  });

  it('开关关闭时不扫描', async () => {
    const { service, outreachTaskService } = createService({
      settings: { RETAIL_RECALL_CRON_ENABLED: 'false' },
    });

    await expect(service.runScheduledRecall()).resolves.toBeNull();
    expect(outreachTaskService.generateRecallTasks).not.toHaveBeenCalled();
  });

  it('按配置调用同一召回 service，只建草稿任务（trigger=SCHEDULER）', async () => {
    const { service, outreachTaskService } = createService({
      settings: {
        RETAIL_RECALL_DEFAULT_CYCLE_DAYS: '45',
        RETAIL_RECALL_MULTIPLIER: '1.8',
        RETAIL_RECALL_COOLDOWN_DAYS: '14',
      },
    });

    const res = await service.runScheduledRecall();

    expect(outreachTaskService.generateRecallTasks).toHaveBeenCalledWith({
      defaultCycleDays: 45,
      multiplier: 1.8,
      cooldownDays: 14,
      trigger: 'SCHEDULER',
    });
    expect(res).toMatchObject({ created: 1, skippedCooldown: 0 });
  });

  it('扫描异常被捕获返回 null，不抛出', async () => {
    const { service } = createService({
      generateImpl: async () => {
        throw new Error('db down');
      },
    });

    await expect(service.runScheduledRecall()).resolves.toBeNull();
  });

  it('重入保护：上一轮未结束时跳过本轮', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { service, outreachTaskService } = createService({
      generateImpl: async () => {
        await pending;
        return {
          asOf: new Date().toISOString(),
          scannedCustomers: 1,
          created: 1,
          skippedActiveRecall: 0,
          skippedCooldown: 0,
          skippedNotDue: 0,
          skippedNoAssignee: 0,
        };
      },
    });

    const first = service.runScheduledRecall();
    const second = await service.runScheduledRecall();
    expect(second).toBeNull();
    expect(outreachTaskService.generateRecallTasks).toHaveBeenCalledTimes(1);
    release();
    await first;
  });

  it('@Cron 固定每日 06:00 且显式设置 Asia/Shanghai 时区', () => {
    const options = Reflect.getMetadata(
      'SCHEDULE_CRON_OPTIONS',
      RecallSchedulerService.prototype.runScheduledRecall,
    );
    expect(options).toMatchObject({
      cronTime: RETAIL_RECALL_CRON_EXPRESSION,
      timeZone: RETAIL_RECALL_TIMEZONE,
    });
    expect(RETAIL_RECALL_CRON_EXPRESSION).toBe('0 6 * * *');
    expect(RETAIL_RECALL_TIMEZONE).toBe('Asia/Shanghai');
    expect(RETAIL_RECALL_RUN_LABEL).toBe('每日 06:00');
  });
});
